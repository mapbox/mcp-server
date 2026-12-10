// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { HttpRequest } from '../../utils/types.js';
import {
  errorText,
  failure,
  okResult,
  reasonOf,
  trimPeriod
} from './apiResults.js';
import {
  MAX_WAIT_SECONDS,
  READ_CUTOFF_MS,
  budget,
  type Sleep
} from './callBudget.js';
import { READ_SCOPES, tilesetsErrorMessage, tilesetsUrl } from './tilesets.js';

export const JobWaitSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_WAIT_SECONDS)
  .default(20)
  .describe(
    'How long to wait for the publish job before returning its status so far; 0 returns after one check.'
  );

export interface ApiJob {
  id: string;
  stage: string;
  version?: string;
  errors?: string[];
  warnings?: string[];
  created: number;
  completed: number | null;
  cu?: number;
}

export const JobSchema = z.object({
  tileset: z.string(),
  job_id: z.string(),
  stage: z
    .string()
    .describe(
      'preprocess, queued or processing while running; success or complete once published; failed or superseded otherwise'
    ),
  done: z.boolean(),
  version: z
    .string()
    .optional()
    .describe(
      'The version the job publishes, which maps show once it succeeds'
    ),
  cu: z
    .number()
    .optional()
    .describe('Processing units (CU) the job used, once known'),
  errors: z.array(z.string()),
  warnings: z.array(z.string())
});

export type Job = z.infer<typeof JobSchema>;

const SUCCEEDED = new Set(['success', 'complete']);
const DONE = new Set([...SUCCEEDED, 'failed', 'superseded']);

/** How a publish stands, from its job. */
export function publishStatus(
  job: Job
): 'publishing' | 'published' | 'failed' | 'superseded' {
  if (SUCCEEDED.has(job.stage)) return 'published';
  if (job.stage === 'failed' || job.stage === 'superseded') return job.stage;
  return 'publishing';
}

export function toJob(tileset: string, job: ApiJob): Job {
  return {
    tileset,
    job_id: job.id,
    stage: job.stage,
    done: DONE.has(job.stage),
    version: job.version,
    cu: job.cu,
    errors: job.errors ?? [],
    warnings: job.warnings ?? []
  };
}

export function describeJob(job: Job): string {
  const name = `\`${job.tileset}\``;
  if (SUCCEEDED.has(job.stage)) {
    const cost = job.cu === undefined ? '' : ` It used ${job.cu} CU.`;
    return `Published ${name}: maps now show version ${job.version}.${cost} To see it, call render_map_tool with layers whose tileset is ${job.tileset} and sourceLayer is a layer name in its recipe.`;
  }
  if (job.stage === 'failed') {
    return `Publishing ${name} failed: ${job.errors.join('; ') || 'no reason given'}. Maps still show the previous version.`;
  }
  if (job.stage === 'superseded') {
    return `Job ${job.job_id} for ${name} was superseded by a later publish.`;
  }
  return `Publishing ${name} is ${job.stage}. Check on it with get_tileset_job_tool and job_id ${job.job_id}.`;
}

export function jobResult(job: Job): CallToolResult {
  return {
    ...okResult(describeJob(job), job),
    isError: job.stage === 'failed'
  };
}

// The API lists a tileset's jobs newest first.
export const latestJobPath = (tileset: string) => `${tileset}/jobs?limit=1`;

/**
 * Reads a publish job until it is done or `deadline` passes. Reads at least
 * once, so a passed deadline returns the current state.
 */
export async function waitForJob(params: {
  httpRequest: HttpRequest;
  accessToken: string;
  tileset: string;
  jobId: string;
  started: number;
  deadline: number;
  sleep: Sleep;
}): Promise<Job | { error: string }> {
  const url = tilesetsUrl(
    params.accessToken,
    `${params.tileset}/jobs/${params.jobId}`
  );
  let interval = 1000;
  for (;;) {
    let response: Response;
    let body: ApiJob | undefined;
    try {
      response = await params.httpRequest(url.toString(), {
        signal: budget(params.started, READ_CUTOFF_MS)
      });
      if (response.ok) body = (await response.json()) as ApiJob;
    } catch (error) {
      return {
        error: `Checking job ${params.jobId} failed (${trimPeriod(reasonOf(error))}).`
      };
    }
    if (!body) {
      return {
        error: errorText(
          failure(
            `Checking job ${params.jobId} of \`${params.tileset}\``,
            response,
            await tilesetsErrorMessage(response),
            READ_SCOPES
          )
        )
      };
    }
    const job = toJob(params.tileset, body);
    const remaining = params.deadline - Date.now();
    if (job.done || remaining <= 0) return job;
    await params.sleep(Math.min(interval, remaining));
    interval = Math.min(interval + 1000, 5000);
  }
}
