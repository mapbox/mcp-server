// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';
import { NO_ACCOUNT } from './apiResults.js';
import { DATASOURCE_ID } from './datasources.js';

export const RecipeLayersSchema = z
  .array(
    z.object({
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
        .default(10)
        .describe(
          'Highest zoom with tiles of their own; above it, maps overzoom them. Each zoom level up costs about four times as much to publish.'
        )
    })
  )
  .min(1)
  .max(20)
  .refine(
    (layers) =>
      new Set(layers.map((l) => l.layer ?? l.datasource)).size ===
      layers.length,
    'Each layer needs its own name: set layer when two share a datasource.'
  );

export const RecipeSchema = z
  .record(z.string(), z.unknown())
  .describe(
    'A complete MTS recipe, for what layers alone cannot express. Every layer source must be mapbox://datasource/{account}/{datasource}.'
  );

export type RecipeLayers = z.infer<typeof RecipeLayersSchema>;
export type Recipe = Record<string, unknown>;

export const RecipeInputSchema = z.object({
  layers: RecipeLayersSchema.optional().describe(
    'The datasources to tile, one layer each. Give this or recipe.'
  ),
  recipe: RecipeSchema.optional()
});

export function resolveRecipe(
  accessToken: string,
  input: z.infer<typeof RecipeInputSchema>
): { recipe: Recipe } | { error: string } {
  const { layers, recipe } = input;
  const ambiguous = { error: 'Give exactly one of layers and recipe.' };
  if (recipe) return layers ? ambiguous : { recipe };
  if (!layers) return ambiguous;
  const account = getUserNameFromToken(accessToken);
  return account
    ? { recipe: recipeFor(account, layers) }
    : { error: NO_ACCOUNT };
}

/** A recipe tiling each datasource as one layer, following its `main` branch. */
export function recipeFor(account: string, layers: RecipeLayers): Recipe {
  return {
    version: 1,
    layers: Object.fromEntries(
      layers.map(({ datasource, layer, minzoom, maxzoom }) => [
        layer ?? datasource,
        {
          source: `mapbox://datasource/${account}/${datasource}`,
          minzoom,
          maxzoom
        }
      ])
    )
  };
}
