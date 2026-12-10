// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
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
  tilesetsErrorMessage,
  tilesetsUrl,
  workbenchHint,
  workbenchUrl
} from '../shared/tilesets.js';
import { resolveRecipe } from '../shared/tilesetRecipes.js';
import {
  CreateTilesetInputSchema,
  type CreateTilesetInput
} from './CreateTilesetTool.input.schema.js';
import {
  CreateTilesetOutputSchema,
  type CreateTilesetOutput
} from './CreateTilesetTool.output.schema.js';

export class CreateTilesetTool extends MapboxApiBasedTool<
  typeof CreateTilesetInputSchema,
  typeof CreateTilesetOutputSchema
> {
  name = 'create_tileset_tool';
  description =
    "Creates a tileset from the user's datasources, so maps and styles can draw them as vector tiles. Give " +
    'layers (one per datasource) or a full MTS recipe. The tileset follows its datasources: a later publish ' +
    'picks up their changes. Nothing is tiled until it is published with publish_tileset_tool.';
  annotations = {
    title: 'Create Tileset',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: CreateTilesetInputSchema,
      outputSchema: CreateTilesetOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: CreateTilesetInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const resolved = resolveRecipe(id, input);
    if ('error' in resolved) return errorResult(resolved.error);

    const response = await this.httpRequest(
      tilesetsUrl(accessToken, id).toString(),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.name,
          description: input.description,
          visibility: input.visibility,
          recipe: resolved.recipe
        })
      }
    );
    if (response.status === 409) {
      return errorResult(
        `Tileset \`${id}\` already exists. Pick another ID, or change its recipe with update_tileset_recipe_tool.`
      );
    }
    if (!response.ok) {
      return failure(
        `Creating tileset \`${id}\``,
        response,
        await tilesetsErrorMessage(response),
        WRITE_SCOPES
      );
    }

    const output: CreateTilesetOutput = {
      id,
      workbench_url: workbenchUrl(id),
      recipe: resolved.recipe
    };
    return okResult(
      `Created tileset \`${id}\`. Nothing is tiled yet: publish it with publish_tileset_tool, which quotes the cost first.${workbenchHint(id)}`,
      output
    );
  }
}
