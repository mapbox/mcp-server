// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { randomBytes } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { getOwnerKeyFromToken, ownerKeyMatches } from '../../utils/jwtUtils.js';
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

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: DeleteTilesetInputSchema,
      outputSchema: DeleteTilesetOutputSchema,
      httpRequest
    });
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
    if (confirmation === 'unavailable') {
      signal?.throwIfAborted();
      const confirmationId =
        input.confirmation_id ?? randomBytes(12).toString('base64url');
      const uri = `delete-tileset:${confirmationId}`;
      const owner = getOwnerKeyFromToken(accessToken);
      if (!input.confirmation_id) {
        temporaryResourceManager.create({
          id: confirmationId,
          uri,
          data: id,
          owner,
          ttl: CONFIRMATION_MINUTES * 60_000
        });
        return okResult(
          `Nothing was deleted. Ask the user, "${prompt}" ` +
            `Only if they agree, call again with confirmation_id "${confirmationId}" within ${CONFIRMATION_MINUTES} minutes.`,
          { tileset: id, deleted: false, confirmation_id: confirmationId }
        );
      }
      const pending = temporaryResourceManager.get(uri);
      if (pending?.data !== id || !ownerKeyMatches(pending.owner, owner)) {
        return errorResult(
          `Invalid or expired confirmation for \`${id}\`. Nothing was deleted. Call again without confirmation_id to request a new confirmation.`
        );
      }
      // Consume before the request so concurrent calls cannot reuse the confirmation.
      temporaryResourceManager.delete(uri);
    }

    const timeout = budget(started, MAX_WAIT_SECONDS * 1000);
    const outcome = await mutateTileset(
      this.httpRequest,
      tilesetsUrl(accessToken, id),
      { method: 'DELETE' },
      signal ? AbortSignal.any([signal, timeout]) : timeout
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
