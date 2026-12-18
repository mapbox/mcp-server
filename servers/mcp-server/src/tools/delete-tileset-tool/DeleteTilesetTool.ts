// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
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

export class DeleteTilesetTool extends MapboxApiBasedTool<
  typeof DeleteTilesetInputSchema,
  typeof DeleteTilesetOutputSchema
> {
  name = 'delete_tileset_tool';
  description =
    "Deletes one of the user's tilesets, which stops its daily hosting charge. Maps and styles using it stop " +
    "showing it, and it can't be undone; its datasources are kept. Delete only when the user asked to, and " +
    'name the tileset back to them first.';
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
    const confirmation = await confirmInApp(
      this.activeServer,
      `Delete tileset ${id}? Maps and styles using it stop showing it, and it can't be undone. Its datasources are kept.`,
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
