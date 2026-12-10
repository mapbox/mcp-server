// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const CreateTilesetOutputSchema = z.object({
  id: z.string().describe('The full tileset ID, account.id'),
  recipe: z.record(z.string(), z.unknown())
});

export type CreateTilesetOutput = z.infer<typeof CreateTilesetOutputSchema>;
