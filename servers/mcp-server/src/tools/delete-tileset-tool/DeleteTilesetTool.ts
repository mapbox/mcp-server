// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { createHmac, randomBytes } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { temporaryResourceManager } from '../../utils/temporaryResourceManager.js';
import type { ToolExecutionContext } from '../../utils/tracing.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
  okResult,
  trimPeriod
} from '../shared/apiResults.js';
import {
  WRITE_SCOPES,
  fullTilesetId,
  noTileset,
  tilesetsUrl
} from '../shared/tilesets.js';
import { mutateTileset } from '../shared/tilesetMutation.js';
import {
  DeleteTilesetInputSchema,
  type DeleteTilesetInput
} from './DeleteTilesetTool.input.schema.js';
import { DeleteTilesetOutputSchema } from './DeleteTilesetTool.output.schema.js';
import { confirmInApp, requestSignal } from '../shared/confirmInApp.js';
import { budget, MAX_WAIT_SECONDS } from '../shared/callBudget.js';

const CONFIRMATION_MINUTES = 5;

/** Shared by all instances that can receive either call of a chat confirmation. */
export interface DeleteConfirmationStore {
  /** Save an opaque marker for ttlSeconds. Return true only after it is stored. */
  save(key: string, ttlSeconds: number): Promise<boolean>;
  /**
   * Check expiry and remove the marker atomically.
   * Return true only for the caller that removed an unexpired marker,
   * false for a missing or expired marker. Throw on a store failure.
   */
  consume(key: string): Promise<boolean>;
}

const localConfirmations: DeleteConfirmationStore = {
  async save(key, ttlSeconds) {
    temporaryResourceManager.create({
      id: key,
      uri: key,
      data: key,
      ttl: ttlSeconds * 1000
    });
    return true;
  },
  async consume(key) {
    // get checks expiry. Keep both operations synchronous to prevent reuse.
    if (!temporaryResourceManager.get(key)) return false;
    return temporaryResourceManager.delete(key);
  }
};

/** Stop waiting for the store at the same deadline as the DELETE. */
async function waitForStore(
  signal: AbortSignal,
  operation: () => Promise<boolean>
): Promise<boolean | undefined> {
  if (signal.aborted) return;
  const stopped = Promise.withResolvers<undefined>();
  const onAbort = () => stopped.resolve(undefined);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const ok = await Promise.race([operation(), stopped.promise]);
    return signal.aborted ? undefined : ok;
  } catch {
    // Store errors can contain private connection details.
    return undefined;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Delete a tileset after in-app approval or a single-use chat confirmation. */
export class DeleteTilesetTool extends MapboxApiBasedTool<
  typeof DeleteTilesetInputSchema,
  typeof DeleteTilesetOutputSchema
> {
  name = 'delete_tileset_tool';
  description =
    "Deletes one of the user's tilesets, which stops its daily hosting charge. Maps and styles using it stop " +
    "showing it, and it can't be undone. Its datasources are kept. Delete only when the user asked to. " +
    'Clients with form support require in-app approval. Unknown client capabilities block deletion. ' +
    'If the tool returns a confirmation_id, name the tileset in chat and call again with that ID only after the user agrees.';
  annotations = {
    title: 'Delete Tileset',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  };

  private readonly confirmationStore: DeleteConfirmationStore;

  constructor(options: {
    httpRequest: HttpRequest;
    confirmationStore?: DeleteConfirmationStore;
  }) {
    super({
      inputSchema: DeleteTilesetInputSchema,
      outputSchema: DeleteTilesetOutputSchema,
      httpRequest: options.httpRequest
    });
    this.confirmationStore = options.confirmationStore ?? localConfirmations;
  }

  protected async execute(
    input: DeleteTilesetInput,
    accessToken: string,
    context: ToolExecutionContext
  ): Promise<CallToolResult> {
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const started = Date.now();
    const signal = requestSignal(context);
    const prompt = `Delete tileset ${id}? Maps and styles using it stop showing it, and it can't be undone. Its datasources are kept.`;
    const confirmation = await confirmInApp(
      this.activeServer,
      prompt,
      'Delete this tileset',
      { started, signal, extra: context.extra }
    );
    if (confirmation === 'timed_out') {
      return errorResult(
        `Confirmation to delete \`${id}\` timed out. Nothing was deleted. Call again to request a new confirmation.`
      );
    }
    if (confirmation === 'failed') {
      return errorResult(
        `Couldn't confirm deletion of \`${id}\` in the app. Nothing was deleted. Call this tool through an MCP server that preserves client capabilities and supports in-app approval.`
      );
    }
    if (confirmation === 'declined') {
      return okResult(
        `The user declined deleting \`${id}\`, so nothing was deleted.`,
        {
          tileset: id,
          deleted: false
        }
      );
    }
    const timeout = budget(started, MAX_WAIT_SECONDS * 1000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    // Await both DELETE paths to keep the timeout alive on older Node releases.
    switch (confirmation) {
      case 'confirmed':
        return await this.deleteTileset(id, accessToken, deadline);
      case 'unavailable': {
        const confirmationId =
          input.confirmation_id ?? randomBytes(12).toString('base64url');
        // Bind the key to the token and tileset without exposing either to the store.
        const digest = createHmac('sha256', accessToken)
          .update(JSON.stringify([id, confirmationId]))
          .digest('base64url');
        const key = `delete-tileset:${digest}`;
        // A store promise can settle before an overdue timer gets to run.
        const timedOut = () =>
          timeout.aborted || Date.now() - started >= MAX_WAIT_SECONDS * 1000;
        const storeError = (operation: 'save' | 'consume') => {
          if (signal?.aborted) {
            return errorResult(
              'The request was cancelled. Nothing was deleted.'
            );
          }
          const reason = timedOut() ? 'timed out' : 'failed';
          console.warn(
            `delete_tileset_tool confirmation store ${operation} ${reason}.`
          );
          return errorResult(
            `The confirmation store ${reason} for \`${id}\`. Nothing was deleted. Ask the server operator to check the store before requesting a new confirmation.`
          );
        };

        if (!input.confirmation_id) {
          const saved = await waitForStore(deadline, () =>
            this.confirmationStore.save(key, CONFIRMATION_MINUTES * 60)
          );
          if (saved !== true || timedOut()) return storeError('save');
          return okResult(
            `Nothing was deleted. Ask the user, "${prompt}" ` +
              `Only if they agree, call again with confirmation_id "${confirmationId}" within ${CONFIRMATION_MINUTES} minutes.`,
            { tileset: id, deleted: false, confirmation_id: confirmationId }
          );
        }

        const consumed = await waitForStore(deadline, () =>
          this.confirmationStore.consume(key)
        );
        if (consumed === undefined || timedOut()) return storeError('consume');
        if (consumed !== true) {
          return errorResult(
            `Invalid or expired confirmation for \`${id}\`. Nothing was deleted. Call again without confirmation_id to request a new confirmation.`
          );
        }
        return await this.deleteTileset(id, accessToken, deadline);
      }
    }
  }

  private async deleteTileset(
    id: string,
    accessToken: string,
    deadline: AbortSignal
  ): Promise<CallToolResult> {
    const outcome = await mutateTileset(
      this.httpRequest,
      tilesetsUrl(accessToken, id),
      { method: 'DELETE' },
      deadline
    );
    switch (outcome.status) {
      case 'written':
        return okResult(
          outcome.alreadyGone
            ? `Tileset \`${id}\` is gone.`
            : `Deleted tileset \`${id}\`.`,
          { tileset: id, deleted: true }
        );
      case 'rejected':
        if (outcome.response.status === 404) return noTileset(id);
        return failure(
          `Deleting tileset \`${id}\``,
          outcome.response,
          outcome.message,
          WRITE_SCOPES
        );
      case 'not_sent':
        return errorResult(
          `Nothing was deleted (${trimPeriod(outcome.reason)}).`
        );
      case 'unknown':
        return errorResult(
          `It's unknown whether \`${id}\` was deleted (${trimPeriod(outcome.reason)}). Check with get_tileset_tool before retrying.`
        );
    }
  }
}
