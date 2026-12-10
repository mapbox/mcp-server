// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  errorText,
  failure,
  trimPeriod
} from './apiResults.js';
import {
  MAX_WAIT_SECONDS,
  READ_CUTOFF_MS,
  budget,
  type Sleep
} from './callBudget.js';
import { DATASOURCE_ID } from './datasources.js';

export const LIST_SCOPE = 'tilesets:list';
export const READ_SCOPES = 'tilesets:read and datasources:read';
export const WRITE_SCOPES = 'tilesets:write and datasources:read';

export const TilesetSchema = z
  .string()
  .regex(
    /^(?:[a-zA-Z0-9-]{1,32}\.)?[a-zA-Z0-9_-]{1,32}$/,
    'Give the tileset ID, such as trails or account.trails.'
  )
  .describe(
    "The tileset: its ID within the user's account, such as trails, or the full account.trails."
  );

/** The `{account}.{id}` form, taking the account from the token when it's left out. */
export function fullTilesetId(
  accessToken: string,
  tileset: string
): string | undefined {
  if (tileset.includes('.')) return tileset;
  const account = getUserNameFromToken(accessToken);
  return account ? `${account}.${tileset}` : undefined;
}

export function noTileset(id: string): CallToolResult {
  return errorResult(`No tileset \`${id}\`.`);
}

export function tilesetsUrl(accessToken: string, path: string): URL {
  const url = new URL(
    `tilesets/v2/${path}`,
    MapboxApiBasedTool.mapboxApiEndpoint
  );
  url.searchParams.set('access_token', accessToken);
  return url;
}

/** The API's message, with each recipe validation problem it lists. */
export async function tilesetsErrorMessage(
  response: Response
): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: string;
      errors?: string[];
    };
    if (body.message) {
      const problems = body.errors?.length
        ? `: ${body.errors.map(trimPeriod).join('; ')}`
        : '';
      return `${response.status}: ${trimPeriod(body.message)}${problems}`;
    }
  } catch {
    // Not JSON: the status line is all there is.
  }
  return `${response.status}: ${response.statusText}`;
}

export const JobWaitSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_WAIT_SECONDS)
  .default(20)
  .describe(
    'How long to wait for the publish job before returning its status so far; 0 returns after one check.'
  );

export const RecipeLayersSchema = z
  .array(
    z.object({
      datasource: z
        .string()
        .regex(
          DATASOURCE_ID,
          'Use letters, digits, hyphens and underscores only.'
        )
        .describe("A datasource in the user's account"),
      layer: z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,64}$/)
        .optional()
        .describe(
          'The layer name styles use for these features; defaults to the datasource ID'
        ),
      minzoom: z.number().int().min(0).max(16).default(0),
      maxzoom: z
        .number()
        .int()
        .min(0)
        .max(16)
        .default(10)
        .describe(
          'Highest zoom with tiles of their own; above it, maps overzoom them. Each zoom level up costs about four times as much to publish.'
        )
    })
  )
  .min(1)
  .max(20)
  .refine(
    (layers) =>
      new Set(layers.map((l) => l.layer ?? l.datasource)).size ===
      layers.length,
    'Each layer needs its own name: set layer when two share a datasource.'
  );

export const RecipeSchema = z
  .record(z.string(), z.unknown())
  .describe(
    'A complete MTS recipe, for what layers alone cannot express. Every layer source must be mapbox://datasource/{account}/{datasource}.'
  );

export type RecipeLayers = z.infer<typeof RecipeLayersSchema>;
export type Recipe = Record<string, unknown>;

export const RecipeInputSchema = z.object({
  layers: RecipeLayersSchema.optional().describe(
    'The datasources to tile, one layer each. Give this or recipe.'
  ),
  recipe: RecipeSchema.optional()
});

/** The recipe the input describes, or why it can't be built. */
export function resolveRecipe(
  accessToken: string,
  input: z.infer<typeof RecipeInputSchema>
): { recipe: Recipe } | { error: string } {
  const { layers, recipe } = input;
  const ambiguous = { error: 'Give exactly one of layers and recipe.' };
  if (recipe) return layers ? ambiguous : { recipe };
  if (!layers) return ambiguous;
  const account = getUserNameFromToken(accessToken);
  return account
    ? { recipe: recipeFor(account, layers) }
    : { error: NO_ACCOUNT };
}

/** A recipe tiling each datasource as one layer, following its `main` branch. */
export function recipeFor(account: string, layers: RecipeLayers): Recipe {
  return {
    version: 1,
    layers: Object.fromEntries(
      layers.map(({ datasource, layer, minzoom, maxzoom }) => [
        layer ?? datasource,
        {
          source: `mapbox://datasource/${account}/${datasource}`,
          minzoom,
          maxzoom
        }
      ])
    )
  };
}

interface Tag {
  version: string;
}

export interface ApiTileset {
  tilesetId: string;
  name?: string;
  type: string;
  visibility: string;
  modified: string;
  tags?: { preview?: Tag; latest?: Tag };
}

export const TilesetSummarySchema = z.object({
  id: z.string().describe('The full tileset ID, account.id'),
  name: z.string().optional(),
  type: z.string().describe('vector, raster or rasterarray'),
  visibility: z.string().describe('public or private'),
  modified: z.string(),
  published_version: z
    .string()
    .optional()
    .describe('The version maps show; absent until the first publish'),
  unpublished_changes: z
    .boolean()
    .describe(
      "Whether the recipe changed since the last publish, so maps don't show it yet. Changes to its datasources show up only in a publish quote."
    )
});

export type TilesetSummary = z.infer<typeof TilesetSummarySchema>;

export function toTilesetSummary(tileset: ApiTileset): TilesetSummary {
  const preview = tileset.tags?.preview?.version;
  const published = tileset.tags?.latest?.version;
  return {
    id: tileset.tilesetId,
    name: tileset.name,
    type: tileset.type,
    visibility: tileset.visibility,
    modified: tileset.modified,
    published_version: published,
    unpublished_changes: preview !== undefined && preview !== published
  };
}

export function describeTileset(tileset: TilesetSummary): string {
  const name =
    tileset.name && tileset.name !== tileset.id ? ` "${tileset.name}"` : '';
  const state = [
    tileset.type,
    tileset.visibility,
    tileset.published_version ? 'published' : 'never published',
    tileset.unpublished_changes ? 'unpublished changes' : undefined
  ]
    .filter(Boolean)
    .join(', ');
  return `${tileset.id}${name} (${state})`;
}

export interface ApiJob {
  id: string;
  stage: string;
  version?: string;
  errors: string[];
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

export function toJob(tileset: string, job: ApiJob): Job {
  return {
    tileset,
    job_id: job.id,
    stage: job.stage,
    done: DONE.has(job.stage),
    version: job.version,
    cu: job.cu,
    errors: job.errors,
    warnings: job.warnings ?? []
  };
}

export function describeJob(job: Job): string {
  const name = `\`${job.tileset}\``;
  if (SUCCEEDED.has(job.stage)) {
    const cost = job.cu === undefined ? '' : ` It used ${job.cu} CU.`;
    return `Published ${name}: maps now show version ${job.version}.${cost}`;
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
    content: [{ type: 'text', text: describeJob(job) }],
    structuredContent: job,
    isError: job.stage === 'failed'
  };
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
    try {
      response = await params.httpRequest(url.toString(), {
        signal: budget(params.started, READ_CUTOFF_MS)
      });
    } catch (error) {
      const reason =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'it took too long'
          : String(error instanceof Error ? error.message : error);
      return {
        error: `Checking job ${params.jobId} failed (${trimPeriod(reason)}).`
      };
    }
    if (!response.ok) {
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
    const job = toJob(params.tileset, (await response.json()) as ApiJob);
    const remaining = params.deadline - Date.now();
    if (job.done || remaining <= 0) return job;
    await params.sleep(Math.min(interval, remaining));
    interval = Math.min(interval + 1000, 5000);
  }
}
