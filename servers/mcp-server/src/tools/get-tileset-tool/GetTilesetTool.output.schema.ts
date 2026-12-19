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
    'The most recent publish, if available'
  ),
  running_job_id: z
    .string()
    .optional()
    .describe(
      'The oldest unfinished job found in the ten most recent publishes'
    ),
  running_job_unknown: z
    .boolean()
    .optional()
    .describe(
      'True when the jobs check failed or an older publish may still be running, even if running_job_id is present'
    )
});

export type GetTilesetOutput = z.infer<typeof GetTilesetOutputSchema>;
