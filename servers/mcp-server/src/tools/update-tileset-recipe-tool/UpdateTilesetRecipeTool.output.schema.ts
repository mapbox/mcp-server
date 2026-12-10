// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const UpdateTilesetRecipeOutputSchema = z.object({
  id: z.string(),
  recipe: z.record(z.string(), z.unknown())
});

export type UpdateTilesetRecipeOutput = z.infer<
  typeof UpdateTilesetRecipeOutputSchema
>;
