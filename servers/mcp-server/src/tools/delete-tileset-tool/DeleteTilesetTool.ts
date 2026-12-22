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
  /** Atomically remove the marker. Only the caller that removed a live key returns true. */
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

/** Delete a tileset after in-app approval or a single-use chat confirmation. */
export class DeleteTilesetTool extends MapboxApiBasedTool<
  typeof DeleteTilesetInputSchema,
  typeof DeleteTilesetOutputSchema
> {
  name = 'delete_tileset_tool';
  description =
    "Deletes one of the user's tilesets, which stops its daily hosting charge. Maps and styles using it stop " +
    "showing it, and it can't be undone. Its datasources are kept. Delete only when the user asked to. " +
    'Clients with form support require in-app approval. Otherwise, name the tileset in chat and call again ' +
    'with the returned confirmation_id only after the user agrees.';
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
      { started, signal }
    );
    if (confirmation === 'timed_out') {
      return errorResult(
        `Confirmation to delete \`${id}\` timed out. Nothing was deleted. Call again to request a new confirmation.`
      );
    }
    if (confirmation === 'failed') {
      return errorResult(
        `Couldn't confirm deletion of \`${id}\` in the app. Nothing was deleted.`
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
    if (confirmation === 'unavailable') {
      const confirmationId =
        input.confirmation_id ?? randomBytes(12).toString('base64url');
      // Bind the key to the token and tileset without exposing either to the store.
      const digest = createHmac('sha256', accessToken)
        .update(JSON.stringify([id, confirmationId]))
        .digest('base64url');
      const ok = await this.updateConfirmation(
        `delete-tileset:${digest}`,
        input.confirmation_id ? 'consume' : 'save',
        deadline
      );
      if (input.confirmation_id && ok === false) {
        return errorResult(
          `Invalid or expired confirmation for \`${id}\`. Nothing was deleted. Call again without confirmation_id to request a new confirmation.`
        );
      }
      if (ok !== true) {
        return errorResult(
          `Couldn't confirm deletion of \`${id}\`. Nothing was deleted.`
        );
      }
      if (!input.confirmation_id) {
        return okResult(
          `Nothing was deleted. Ask the user, "${prompt}" ` +
            `Only if they agree, call again with confirmation_id "${confirmationId}" within ${CONFIRMATION_MINUTES} minutes.`,
          { tileset: id, deleted: false, confirmation_id: confirmationId }
        );
      }
    }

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

  /** A remote store may stall. Stop waiting at the same deadline as the DELETE. */
  private async updateConfirmation(
    key: string,
    action: 'save' | 'consume',
    signal: AbortSignal
  ): Promise<boolean | undefined> {
    if (signal.aborted) return;
    const stopped = Promise.withResolvers<undefined>();
    const onAbort = () => stopped.resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const pending =
        action === 'consume'
          ? this.confirmationStore.consume(key)
          : this.confirmationStore.save(key, CONFIRMATION_MINUTES * 60);
      const ok = await Promise.race([pending, stopped.promise]);
      return signal.aborted ? undefined : ok;
    } catch {
      // Store errors can contain private connection details.
      return undefined;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
