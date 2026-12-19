// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const CreateTilesetOutputSchema = z.object({
  id: z.string().describe('The full tileset ID, account.id'),
  workbench_url: z
    .string()
    .optional()
    .describe(
      'Where the user previews, edits and publishes it in Data Workbench'
    ),
  recipe: z.record(z.string(), z.unknown())
});

export type CreateTilesetOutput = z.infer<typeof CreateTilesetOutputSchema>;
