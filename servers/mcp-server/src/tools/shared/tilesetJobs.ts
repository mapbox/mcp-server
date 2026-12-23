// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { renderHint } from '../../utils/storeMapPayload.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NEXT_LINK,
  errorText,
  failure,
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

interface ApiJob {
  id: string;
  stage: string;
  version?: string;
  errors?: string[];
  warnings?: string[];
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
    .describe('The tileset version associated with this job'),
  cu: z
    .number()
    .optional()
    .describe('Processing units (CU) the job used, once known'),
  errors: z.array(z.string()),
  warnings: z.array(z.string())
});

type Job = z.infer<typeof JobSchema>;

const SUCCEEDED = new Set(['success', 'complete']);
const DONE = new Set([...SUCCEEDED, 'failed', 'superseded']);

function toJob(tileset: string, job: ApiJob): Job {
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

export function describeJob(job: Job, { includeMapHint = false } = {}): string {
  const name = `\`${job.tileset}\``;
  if (SUCCEEDED.has(job.stage)) {
    const target = job.version ? `version ${job.version} of ${name}` : name;
    const cost = job.cu === undefined ? '' : ` It used ${job.cu} CU.`;
    const hint = includeMapHint ? renderHint({ tileset: job.tileset }) : '';
    return `Job ${job.job_id} published ${target}.${cost}${hint}`;
  }
  if (job.stage === 'failed') {
    return `Publishing ${name} failed: ${job.errors.join('; ') || 'no reason given'}.`;
  }
  if (job.stage === 'superseded') {
    return `Job ${job.job_id} for ${name} was superseded by a later publish.`;
  }
  return `Publishing ${name} is ${job.stage}. Check on it with get_tileset_job_tool and job_id ${job.job_id}.`;
}

type RecentJobs = {
  latest_job?: Job;
  running_job_id?: string;
  running_job_unknown?: boolean;
  accessDenied?: boolean;
};

/** The jobs API returns 404 for no matching jobs. Other failures leave publish activity unknown. */
export async function readRecentJobs(
  httpRequest: HttpRequest,
  accessToken: string,
  tileset: string,
  started = Date.now()
): Promise<RecentJobs> {
  const url = tilesetsUrl(accessToken, `${tileset}/jobs`);
  url.searchParams.set('limit', '10');
  let jobs: ApiJob[];
  let link: string | null;
  try {
    const response = await httpRequest(url.toString(), {
      signal: budget(started, MAX_WAIT_SECONDS * 1000)
    });
    if (response.status === 404) return {};
    if (!response.ok) {
      return {
        running_job_unknown: true,
        accessDenied: response.status === 401 || response.status === 403
      };
    }
    jobs = (await response.json()) as ApiJob[];
    if (!Array.isArray(jobs) || jobs.some((job) => !job?.id || !job.stage)) {
      return { running_job_unknown: true };
    }
    link = response.headers.get('link');
  } catch {
    return { running_job_unknown: true };
  }

  // Jobs are newest first. Report the oldest unfinished job on this page.
  const running = jobs.findLast((job) => !DONE.has(job.stage));
  const result: RecentJobs = {};
  if (jobs.length) result.latest_job = toJob(tileset, jobs[0]);
  if (running) result.running_job_id = running.id;

  // Superseded jobs can hide an older publish until we see a success or failure.
  const hasSuperseded = jobs.some(({ stage }) => stage === 'superseded');
  const onlyUnfinishedOrSuperseded = jobs.every(
    ({ stage }) => !DONE.has(stage) || stage === 'superseded'
  );
  if (
    hasSuperseded &&
    onlyUnfinishedOrSuperseded &&
    NEXT_LINK.test(link ?? '')
  ) {
    result.running_job_unknown = true;
  }
  return result;
}

export function jobHistoryHint(
  tileset: string,
  inWorkbench: boolean,
  accessDenied = false
): string {
  const hint = inWorkbench
    ? 'Check the Jobs tab in Data Workbench before publishing again.'
    : `Check publish jobs with GET /tilesets/v2/${tileset}/jobs in the Tilesets API before publishing again.`;
  return accessDenied
    ? `Checking publish jobs requires an access token with the ${READ_SCOPES} scopes. ${hint}`
    : hint;
}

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
