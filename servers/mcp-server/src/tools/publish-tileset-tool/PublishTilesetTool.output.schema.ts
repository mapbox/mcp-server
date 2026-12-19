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
      'quoted: a cost to confirm; declined: the user turned the publish down; planning: the quote is still being worked out, call again; no_work: maps already show this recipe; publishing: the job was submitted, check its status before publishing again; published, failed or superseded: how the job ended'
    ),
  cu: z.number().optional().describe('Estimated compute usage in CU'),
  quote_id: z
    .string()
    .optional()
    .describe('Pass back once the user agrees to the cost'),
  message: z.string().optional().describe("The API's note on the quote"),
  running_job_id: z
    .string()
    .optional()
    .describe(
      'The oldest unfinished job found in the ten most recent publishes when quoted'
    ),
  running_job_unknown: z
    .boolean()
    .optional()
    .describe(
      'True when the jobs check failed or an older publish may still be running, even if running_job_id is present'
    ),
  job_id: z.string().optional().describe('The submitted publish job'),
  job: JobSchema.optional()
});

export type PublishTilesetOutput = z.infer<typeof PublishTilesetOutputSchema>;
