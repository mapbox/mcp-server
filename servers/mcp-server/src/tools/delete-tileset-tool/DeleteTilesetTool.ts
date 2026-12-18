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
  okResult
} from '../shared/apiResults.js';
import {
  WRITE_SCOPES,
  fullTilesetId,
  noTileset,
  tilesetsErrorMessage,
  tilesetsUrl
} from '../shared/tilesets.js';
import {
  DeleteTilesetInputSchema,
  type DeleteTilesetInput
} from './DeleteTilesetTool.input.schema.js';
import { DeleteTilesetOutputSchema } from './DeleteTilesetTool.output.schema.js';
import { confirmInApp, requestSignal } from '../shared/confirmInApp.js';

const CONFIRMATION_MINUTES = 5;

export class DeleteTilesetTool extends MapboxApiBasedTool<
  typeof DeleteTilesetInputSchema,
  typeof DeleteTilesetOutputSchema
> {
  name = 'delete_tileset_tool';
  description =
    "Deletes one of the user's tilesets, which stops its daily hosting charge. Maps and styles using it stop " +
    "showing it, and it can't be undone. Its datasources are kept. Delete only when the user asked to. " +
    'If the app cannot ask for confirmation, name the tileset to the user and call again with the returned ' +
    'confirmation_id only after they agree.';
  annotations = {
    title: 'Delete Tileset',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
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
    const signal = requestSignal(context);
    const prompt = `Delete tileset ${id}? Maps and styles using it stop showing it, and it can't be undone. Its datasources are kept.`;
    const confirmation = await confirmInApp(
      this.activeServer,
      prompt,
      'Delete this tileset',
      signal
    );
    if (confirmation === 'failed') {
      return errorResult(
        `Couldn't ask the user to confirm deleting \`${id}\` in the app; nothing was deleted.`
      );
    }
    if (confirmation === 'declined') {
      return okResult(
        `The user declined deleting \`${id}\`; nothing was deleted.`,
        {
          tileset: id,
          deleted: false
        }
      );
    }
    signal?.throwIfAborted();
    if (confirmation === 'unavailable') {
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
      // Consume before the request so concurrent calls cannot reuse the same confirmation.
      temporaryResourceManager.delete(uri);
    }
    const response = await this.httpRequest(
      tilesetsUrl(accessToken, id).toString(),
      { method: 'DELETE' }
    );
    if (response.status === 404) return noTileset(id);
    if (!response.ok) {
      return failure(
        `Deleting tileset \`${id}\``,
        response,
        await tilesetsErrorMessage(response),
        WRITE_SCOPES
      );
    }
    return okResult(`Deleted tileset \`${id}\`.`, {
      tileset: id,
      deleted: true
    });
  }
}
