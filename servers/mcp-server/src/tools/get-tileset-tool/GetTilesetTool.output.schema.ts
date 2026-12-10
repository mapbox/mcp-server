// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { JobSchema } from '../shared/tilesetJobs.js';
import { TilesetSummarySchema } from '../shared/tilesets.js';

export const GetTilesetOutputSchema = TilesetSummarySchema.extend({
  recipe: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('The working recipe; absent on a tileset that has none yet'),
  latest_job: JobSchema.optional().describe(
    'The most recent publish; absent if it was never published'
  )
});

export type GetTilesetOutput = z.infer<typeof GetTilesetOutputSchema>;
