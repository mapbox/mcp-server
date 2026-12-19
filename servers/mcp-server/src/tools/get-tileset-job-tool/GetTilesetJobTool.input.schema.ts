// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { JobWaitSecondsSchema } from '../shared/tilesetJobs.js';
import { TilesetSchema } from '../shared/tilesets.js';

export const GetTilesetJobInputSchema = z.object({
  tileset: TilesetSchema,
  job_id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .describe(
      'The publish job ID, including a running_job_id from a quote or get_tileset_tool.'
    ),
  wait_seconds: JobWaitSecondsSchema.default(0)
});

export type GetTilesetJobInput = z.infer<typeof GetTilesetJobInputSchema>;
