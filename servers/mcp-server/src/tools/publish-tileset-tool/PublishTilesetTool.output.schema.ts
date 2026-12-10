// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { JobSchema } from '../shared/tilesetJobs.js';

export const PublishTilesetOutputSchema = z.object({
  tileset: z.string(),
  status: z
    .enum([
      'quoted',
      'declined',
      'planning',
      'no_work',
      'publishing',
      'published',
      'failed',
      'superseded'
    ])
    .describe(
      'quoted: a cost to confirm; declined: the user turned the publish down; planning: the quote is still being worked out, call again; no_work: maps already show this recipe; publishing: the job is running, check on it, never publish again; published, failed or superseded: how the job ended'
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
  running_job_unknown: z
    .boolean()
    .optional()
    .describe(
      "True when it couldn't be checked whether a publish is already running"
    ),
  job_id: z.string().optional().describe('The submitted publish job'),
  workbench_url: z
    .string()
    .optional()
    .describe(
      'The tileset in Data Workbench, where the user can preview it before publishing'
    ),
  job: JobSchema.optional()
});

export type PublishTilesetOutput = z.infer<typeof PublishTilesetOutputSchema>;
