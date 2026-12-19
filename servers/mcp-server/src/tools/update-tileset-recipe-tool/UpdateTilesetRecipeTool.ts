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
  okResult,
  reasonOf,
  trimPeriod
} from '../shared/apiResults.js';
import { MAX_WAIT_SECONDS } from '../shared/callBudget.js';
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
import {
  recipeType,
  resolveRecipe,
  type Recipe
} from '../shared/tilesetRecipes.js';
import {
  UpdateTilesetRecipeInputSchema,
  type UpdateTilesetRecipeInput
} from './UpdateTilesetRecipeTool.input.schema.js';
import {
  UpdateTilesetRecipeOutputSchema,
  type UpdateTilesetRecipeOutput
} from './UpdateTilesetRecipeTool.output.schema.js';
import { mutateTileset } from '../shared/tilesetMutation.js';

// PUT replaces the whole recipe. Reject overlapping updates in this process
// so two adds cannot read and overwrite the same starting recipe. A stale GET
// or an edit from another server or Data Workbench still needs API support
// for If-Match on the recipe revision, then a fresh merge on 412.
const updating = new Set<string>();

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
    idempotentHint: false,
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

    if (updating.has(id)) {
      return errorResult(
        `Another update to the recipe of \`${id}\` is still running. Nothing was written. Try again once it finishes.`
      );
    }
    const caller = requestSignal(context);
    const timeout = AbortSignal.timeout(MAX_WAIT_SECONDS * 1000);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    const url = tilesetsUrl(accessToken, `${id}/recipe`);
    const notWritten = (reason: string) =>
      errorResult(
        `Updating the recipe of \`${id}\` stopped before the write started (${trimPeriod(reason)}). No recipe was written.`
      );
    updating.add(id);
    // A PUT still in flight after the caller left keeps the tileset busy.
    let busyUntil: Promise<unknown> = Promise.resolve();
    try {
      let { recipe } = resolved;
      if (input.add) {
        const merged = await this.addToExisting(url, id, recipe, signal).catch(
          (error: unknown) => ({ error: notWritten(reasonOf(error)) })
        );
        if ('error' in merged) return merged.error;
        recipe = merged.recipe;
      }

      const outcome = await mutateTileset(
        this.httpRequest,
        url,
        { method: 'PUT', body: JSON.stringify(recipe) },
        signal
      );
      switch (outcome.status) {
        case 'written': {
          const output: UpdateTilesetRecipeOutput = {
            id,
            workbench_url: workbenchUrl(id, recipeType(recipe)),
            recipe
          };
          return okResult(
            `Updated the recipe of \`${id}\`. Maps show the change once it is published with publish_tileset_tool.${workbenchHint(output.workbench_url)}`,
            output
          );
        }
        case 'not_sent':
          return notWritten(outcome.reason);
        case 'unknown':
          if (outcome.pending) busyUntil = outcome.pending;
          return errorResult(
            `It's unknown whether the change took effect for \`${id}\` (${trimPeriod(outcome.reason)}). Check the recipe with get_tileset_tool before retrying.`
          );
        case 'rejected':
          if (outcome.response.status === 404) return noTileset(id);
          return failure(
            `Updating the recipe of \`${id}\``,
            outcome.response,
            outcome.message,
            WRITE_SCOPES
          );
      }
    } finally {
      const free = () => updating.delete(id);
      void busyUntil.then(free, free);
    }
  }

  private async addToExisting(
    url: URL,
    id: string,
    added: Recipe,
    signal: AbortSignal
  ): Promise<{ recipe: Recipe } | { error: CallToolResult }> {
    const response = await this.httpRequest(url.toString(), { signal });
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
