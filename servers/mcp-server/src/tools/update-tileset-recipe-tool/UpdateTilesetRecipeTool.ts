// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { NO_ACCOUNT, errorResult, failure } from '../shared/apiResults.js';
import {
  WRITE_SCOPES,
  fullTilesetId,
  resolveRecipe,
  tilesetsErrorMessage,
  tilesetsUrl
} from '../shared/tilesets.js';
import {
  UpdateTilesetRecipeInputSchema,
  type UpdateTilesetRecipeInput
} from './UpdateTilesetRecipeTool.input.schema.js';
import {
  UpdateTilesetRecipeOutputSchema,
  type UpdateTilesetRecipeOutput
} from './UpdateTilesetRecipeTool.output.schema.js';

export class UpdateTilesetRecipeTool extends MapboxApiBasedTool<
  typeof UpdateTilesetRecipeInputSchema,
  typeof UpdateTilesetRecipeOutputSchema
> {
  name = 'update_tileset_recipe_tool';
  description =
    "Replaces a tileset's recipe: which datasources it tiles, as which layers, at which zooms. Read the current " +
    'recipe with get_tileset_tool first and send the whole new one. Maps keep showing the published version ' +
    'until the tileset is published again with publish_tileset_tool.';
  annotations = {
    title: 'Update Tileset Recipe',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: UpdateTilesetRecipeInputSchema,
      outputSchema: UpdateTilesetRecipeOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: UpdateTilesetRecipeInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const resolved = resolveRecipe(accessToken, input);
    if ('error' in resolved) return errorResult(resolved.error);

    const response = await this.httpRequest(
      tilesetsUrl(accessToken, `${id}/recipe`).toString(),
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(resolved.recipe)
      }
    );
    if (response.status === 404) return errorResult(`No tileset \`${id}\`.`);
    if (!response.ok) {
      return failure(
        `Updating the recipe of \`${id}\``,
        response,
        await tilesetsErrorMessage(response),
        WRITE_SCOPES
      );
    }

    const output: UpdateTilesetRecipeOutput = { id, recipe: resolved.recipe };
    return {
      content: [
        {
          type: 'text',
          text: `Updated the recipe of \`${id}\`. Maps show the change once it is published with publish_tileset_tool.`
        }
      ],
      structuredContent: output,
      isError: false
    };
  }
}
