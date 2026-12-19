// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const UpdateTilesetRecipeOutputSchema = z.object({
  id: z.string(),
  workbench_url: z
    .string()
    .optional()
    .describe(
      'Where the user previews, edits and publishes it in Data Workbench'
    ),
  recipe: z.record(z.string(), z.unknown())
});

export type UpdateTilesetRecipeOutput = z.infer<
  typeof UpdateTilesetRecipeOutputSchema
>;
