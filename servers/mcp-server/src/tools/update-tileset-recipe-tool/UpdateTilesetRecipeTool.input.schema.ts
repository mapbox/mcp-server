// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { RecipeInputSchema } from '../shared/tilesetRecipes.js';
import { TilesetSchema } from '../shared/tilesets.js';

export const UpdateTilesetRecipeInputSchema = RecipeInputSchema.extend({
  tileset: TilesetSchema,
  add: z
    .boolean()
    .default(false)
    .describe(
      'With layers: add them to the recipe the tileset has, keeping its other layers and their options. ' +
        'Without it, the recipe is replaced whole.'
    )
});

export type UpdateTilesetRecipeInput = z.infer<
  typeof UpdateTilesetRecipeInputSchema
>;
