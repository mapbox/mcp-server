// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { JobSchema } from '../shared/tilesetJobs.js';

export const PublishTilesetOutputSchema = z.object({
  tileset: z.string(),
  status: z
    .enum(['quoted', 'planning', 'no_work', 'submitted'])
    .describe(
      'quoted: a cost to confirm; planning: the quote is still being worked out, call again; no_work: maps already show this recipe; submitted: a publish job is running or done'
    ),
  cu: z
    .number()
    .optional()
    .describe('Estimated processing units (CU) the publish is billed'),
  quote_id: z
    .string()
    .optional()
    .describe('Pass back once the user agrees to the cost'),
  message: z.string().optional().describe("The API's note on the quote"),
  running_job_id: z
    .string()
    .optional()
    .describe(
      'A publish of this tileset already running when quoted; publishing again is billed again'
    ),
  job_id: z.string().optional().describe('The submitted publish job'),
  job: JobSchema.optional()
});

export type PublishTilesetOutput = z.infer<typeof PublishTilesetOutputSchema>;
