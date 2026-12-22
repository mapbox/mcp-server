// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { TilesetSummarySchema } from '../shared/tilesets.js';

export const ListTilesetsOutputSchema = z.object({
  tilesets: z.array(TilesetSummarySchema),
  next_start: z
    .string()
    .optional()
    .describe('Pass as `start` for the next page. Absent on the last page.')
});

export type ListTilesetsOutput = z.infer<typeof ListTilesetsOutputSchema>;
