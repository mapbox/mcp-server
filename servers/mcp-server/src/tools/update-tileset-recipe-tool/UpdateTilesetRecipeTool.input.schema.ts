// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { z } from 'zod';
import { RecipeInputSchema } from '../shared/tilesetRecipes.js';
import { TilesetSchema } from '../shared/tilesets.js';

export const UpdateTilesetRecipeInputSchema = RecipeInputSchema.extend({
  tileset: TilesetSchema
});

export type UpdateTilesetRecipeInput = z.infer<
  typeof UpdateTilesetRecipeInputSchema
>;
