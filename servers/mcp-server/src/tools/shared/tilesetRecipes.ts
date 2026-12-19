// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { DATASOURCE_ID } from './datasources.js';

export const RecipeLayersSchema = z
  .array(
    z
      .object({
        datasource: z
          .string()
          .regex(
            DATASOURCE_ID,
            'Use letters, digits, hyphens and underscores only.'
          )
          .describe("A datasource in the user's account"),
        layer: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,64}$/)
          .optional()
          .describe(
            'The layer name styles use for these features; defaults to the datasource ID'
          ),
        minzoom: z.number().int().min(0).max(16).default(0),
        maxzoom: z
          .number()
          .int()
          .min(0)
          .max(16)
          .default(12)
          .describe(
            'Highest zoom with tiles of their own; above it, maps overzoom them. Each zoom level up costs about four times as much to publish; the default matches Data Workbench.'
          )
      })
      .refine(
        (l) => l.minzoom <= l.maxzoom,
        'minzoom must not be above maxzoom.'
      )
  )
  .min(1)
  .max(20)
  .refine(
    (layers) =>
      new Set(layers.map((l) => l.layer ?? l.datasource)).size ===
      layers.length,
    'Each layer needs its own name: set layer when two share a datasource.'
  );

const RecipeSchema = z
  .record(z.string(), z.unknown())
  .describe(
    'A complete MTS recipe, for what layers alone cannot express. Every layer source must be ' +
      'mapbox://datasource/{account}/{datasource}, and every layer needs minzoom and maxzoom (0-16). Common ' +
      'options per layer: features.filter (an expression, e.g. ["==", ["get", "name"], "City Park"]), ' +
      'features.attributes.allowed_output (properties to keep), features.simplification (0-4096, default 4; ' +
      'lower keeps more detail). Spec: https://docs.mapbox.com/mapbox-tiling-service/recipe-specification/vector/ ' +
      "If unsure of an option, don't guess: the user can edit the recipe in Data Workbench, linked from the results."
  );

type RecipeLayers = z.infer<typeof RecipeLayersSchema>;
export type Recipe = Record<string, unknown>;

/** MTS treats a recipe without a type as vector. */
export const recipeType = (recipe: Recipe): unknown => recipe.type ?? 'vector';

export const RecipeInputSchema = z.object({
  layers: RecipeLayersSchema.optional().describe(
    'The datasources to tile, one layer each. Give this or recipe.'
  ),
  recipe: RecipeSchema.optional()
});

/** The recipe the input describes, with datasources from the tileset's own account. */
export function resolveRecipe(
  tileset: string,
  input: z.infer<typeof RecipeInputSchema>
): { recipe: Recipe } | { error: string } {
  const { layers, recipe } = input;
  const ambiguous = { error: 'Give exactly one of layers and recipe.' };
  if (recipe) return layers ? ambiguous : { recipe };
  if (!layers) return ambiguous;
  return { recipe: recipeFor(tileset.split('.')[0], layers) };
}

/**
 * A recipe tiling each datasource as one layer, following its `main` branch, in the shape Data Workbench
 * makes, so the tileset opens and edits there the same way.
 */
export function recipeFor(account: string, layers: RecipeLayers): Recipe {
  return {
    version: 1,
    layers: Object.fromEntries(
      layers.map(({ datasource, layer, minzoom, maxzoom }) => [
        layer ?? datasource,
        {
          source: `mapbox://datasource/${account}/${datasource}`,
          minzoom,
          maxzoom,
          features: { simplification: 1 }
        }
      ])
    )
  };
}
