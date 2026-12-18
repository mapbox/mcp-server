// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { ToolExecutionContext } from '../../utils/tracing.js';
import type { HttpRequest } from '../../utils/types.js';
import { requestSignal } from '../shared/confirmInApp.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
  okResult
} from '../shared/apiResults.js';
import {
  READ_SCOPES,
  WRITE_SCOPES,
  fullTilesetId,
  noTileset,
  tilesetsErrorMessage,
  tilesetsUrl,
  workbenchHint,
  workbenchUrl
} from '../shared/tilesets.js';
import { resolveRecipe, type Recipe } from '../shared/tilesetRecipes.js';
import {
  UpdateTilesetRecipeInputSchema,
  type UpdateTilesetRecipeInput
} from './UpdateTilesetRecipeTool.input.schema.js';
import {
  UpdateTilesetRecipeOutputSchema,
  type UpdateTilesetRecipeOutput
} from './UpdateTilesetRecipeTool.output.schema.js';

// PUT replaces the whole recipe. Queue updates per tileset in this process
// so each add reads after the previous write finishes. A simpler local option
// is to reject overlapping calls and ask the caller to retry.
//
// A stale GET can still miss that write, and Data Workbench or another server
// can edit the recipe between GET and PUT. The API could catch both cases by
// enforcing If-Match against the working recipe's revision. On HTTP 412, an
// add should read the recipe again and merge the requested layers.
const pendingUpdates = new Map<string, Promise<void>>();

export class UpdateTilesetRecipeTool extends MapboxApiBasedTool<
  typeof UpdateTilesetRecipeInputSchema,
  typeof UpdateTilesetRecipeOutputSchema
> {
  name = 'update_tileset_recipe_tool';
  description =
    "Changes a tileset's recipe: which datasources it tiles, as which layers, at which zooms. To add " +
    "datasources to a tileset, give layers with add: true, which keeps the tileset's other layers. Otherwise " +
    'the recipe is replaced whole: read the current one with get_tileset_tool first and send the complete new ' +
    'one. Maps keep showing the published version until the tileset is published again with ' +
    'publish_tileset_tool.';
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
    accessToken: string,
    context: ToolExecutionContext
  ): Promise<CallToolResult> {
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const resolved = resolveRecipe(id, input);
    if ('error' in resolved) return errorResult(resolved.error);
    if (input.add && input.recipe) {
      return errorResult('add works with layers, not with a full recipe.');
    }

    const signal = requestSignal(context);
    const previous = pendingUpdates.get(id);
    const current = Promise.withResolvers<void>();
    pendingUpdates.set(id, current.promise);
    try {
      if (previous) {
        await previous;
        signal?.throwIfAborted();
      }
      const merged = input.add
        ? await this.addToExisting(accessToken, id, resolved.recipe)
        : resolved;
      if ('error' in merged) return merged.error;

      signal?.throwIfAborted();
      return await this.putRecipe(accessToken, id, merged.recipe);
    } finally {
      current.resolve();
      if (pendingUpdates.get(id) === current.promise) pendingUpdates.delete(id);
    }
  }

  private async putRecipe(
    accessToken: string,
    id: string,
    recipe: Recipe
  ): Promise<CallToolResult> {
    const response = await this.httpRequest(
      tilesetsUrl(accessToken, `${id}/recipe`).toString(),
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(recipe)
      }
    );
    if (response.status === 404) return noTileset(id);
    if (!response.ok) {
      return failure(
        `Updating the recipe of \`${id}\``,
        response,
        await tilesetsErrorMessage(response),
        WRITE_SCOPES
      );
    }

    const output: UpdateTilesetRecipeOutput = {
      id,
      workbench_url: workbenchUrl(id),
      recipe
    };
    return okResult(
      `Updated the recipe of \`${id}\`. Maps show the change once it is published with publish_tileset_tool.${workbenchHint(id)}`,
      output
    );
  }

  private async addToExisting(
    accessToken: string,
    id: string,
    added: Recipe
  ): Promise<{ recipe: Recipe } | { error: CallToolResult }> {
    const response = await this.httpRequest(
      tilesetsUrl(accessToken, `${id}/recipe`).toString()
    );
    if (!response.ok && response.status !== 404) {
      return {
        error: failure(
          `Reading the recipe of \`${id}\``,
          response,
          await tilesetsErrorMessage(response),
          READ_SCOPES
        )
      };
    }
    const current = (response.ok
      ? ((await response.json()) as { recipe?: Recipe } | null)?.recipe
      : undefined) ?? { version: 1, layers: {} };
    const layers = (current.layers ?? {}) as Record<string, unknown>;
    const newLayers = added.layers as Record<string, unknown>;
    const taken = Object.keys(newLayers).filter((name) =>
      Object.hasOwn(layers, name)
    );
    if (taken.length > 0) {
      return {
        error: errorResult(
          `\`${id}\` already has a layer named ${taken.join(', ')}. Give the new layer another name with layer.`
        )
      };
    }
    return { recipe: { ...current, layers: { ...layers, ...newLayers } } };
  }
}
