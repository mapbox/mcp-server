// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
  okResult,
  reasonOf,
  trimPeriod
} from '../shared/apiResults.js';
import {
  WRITE_SCOPES,
  fullTilesetId,
  tilesetsErrorMessage,
  tilesetsUrl,
  workbenchHint,
  workbenchUrl
} from '../shared/tilesets.js';
import { recipeType, resolveRecipe } from '../shared/tilesetRecipes.js';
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

    const url = tilesetsUrl(accessToken, id).toString();
    const body = JSON.stringify({
      name: input.name,
      description: input.description,
      visibility: input.visibility,
      recipe: resolved.recipe
    });
    let response: Response;
    try {
      response = await this.httpRequest(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
    } catch (error) {
      return unknownOutcome(id, reasonOf(error));
    }
    if (response.status >= 500) {
      return unknownOutcome(id, await tilesetsErrorMessage(response));
    }
    if (response.status === 409) {
      return errorResult(
        `Tileset \`${id}\` already exists. Check it with get_tileset_tool before choosing another ID. ` +
          'Use update_tileset_recipe_tool only if the user wants to change the existing tileset.'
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
      workbench_url: workbenchUrl(id, recipeType(resolved.recipe)),
      recipe: resolved.recipe
    };
    return okResult(
      `Created tileset \`${id}\`. Nothing is tiled yet: publish it with publish_tileset_tool, which quotes the cost first.${workbenchHint(output.workbench_url)}`,
      output
    );
  }
}

function unknownOutcome(id: string, reason: string): CallToolResult {
  return errorResult(
    `It's unknown whether \`${id}\` was created (${trimPeriod(reason)}). Check that ID with get_tileset_tool before creating it again or choosing another ID.`
  );
}
