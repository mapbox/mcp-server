// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { HttpRequest } from '../../utils/types.js';
import { errorText, failure, trimPeriod } from './datasources.js';

/** The longest a tool call runs before returning, under the MCP SDK's 60 s default request timeout. */
export const MAX_WAIT_SECONDS = 45;

/** When a status read still running is given up, so the call returns before the client times out. */
export const READ_CUTOFF_MS = 50_000;

/** Aborts a request once the call has run `ms`. */
export function budget(started: number, ms: number): AbortSignal {
  return AbortSignal.timeout(Math.max(started + ms - Date.now(), 0));
}

/** The upload IDs both upload tools accept: safe to put in a URL path as they are. */
export const UPLOAD_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const WaitSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_WAIT_SECONDS)
  .default(20)
  .describe(
    'How long to wait for ingestion to finish before returning the status so far. Counted from the start of the call, so time spent sending the upload counts toward it; 0 returns after one status check.'
  );

const TERMINAL = new Set(['completed', 'failed', 'retry']);

const EFFECTS: Record<string, string> = {
  '1': 'feature dropped',
  '2': 'feature modified',
  '3': 'property modified',
  '9': 'whole dataset'
};

const WarningSchema = z.object({
  code: z.string().describe('Stable code, such as DW101'),
  effect: z
    .string()
    .describe(
      "What happened, from the code's range: feature dropped, feature modified, property modified, or whole dataset"
    ),
  message: z.string(),
  count: z.number().describe('How many times it happened in the upload'),
  examples: z
    .array(z.string())
    .optional()
    .describe(
      'Up to 5 affected features, located in the data as uploaded, such as features[17]'
    ),
  details: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Further data some codes carry, as the API gives it')
});

export const UploadStatusSchema = z.object({
  datasource: z.string(),
  upload_id: z.string(),
  status: z
    .string()
    .describe(
      'processing or committed while ingesting; completed, failed, or retry once done'
    ),
  done: z.boolean().describe('Whether ingestion has finished, either way'),
  operation: z.string().optional().describe('append or overwrite'),
  version: z
    .string()
    .optional()
    .describe('The version the upload produced, once completed'),
  parent_version: z
    .string()
    .optional()
    .describe(
      "The version the upload's version was built on; restore it to undo the upload. Absent for a first version."
    ),
  error: z.string().optional().describe('Why it failed'),
  dropped_features: z
    .number()
    .optional()
    .describe(
      "Features left out of the version. Absent when warnings weren't reported."
    ),
  warnings: z
    .array(WarningSchema)
    .optional()
    .describe(
      "Changes made to the data on its way in. Absent when they weren't reported, which doesn't mean there were none."
    )
});

export type UploadStatus = z.infer<typeof UploadStatusSchema>;

interface ApiUploadState {
  upload_id: string;
  status: string;
  operation?: string;
  version?: string;
  error?: string;
  warnings?: {
    code: string;
    message: string;
    count: number;
    occurrences?: { id?: string | number; location?: string }[];
    details?: Record<string, unknown>;
  }[];
}

function describeOccurrence(occurrence: {
  id?: string | number;
  location?: string;
}): string {
  const id =
    occurrence.id === undefined ? '' : `id ${JSON.stringify(occurrence.id)}`;
  if (!occurrence.location) return id;
  return id ? `${occurrence.location} (${id})` : occurrence.location;
}

export function toUploadStatus(
  datasource: string,
  state: ApiUploadState
): UploadStatus {
  const status: UploadStatus = {
    datasource,
    upload_id: state.upload_id,
    status: state.status,
    done: TERMINAL.has(state.status)
  };
  if (state.operation) status.operation = state.operation;
  if (state.version) status.version = state.version;
  if (state.error) status.error = state.error;
  if (state.warnings) {
    status.warnings = state.warnings.map((w) => {
      const examples = (w.occurrences ?? [])
        .slice(0, 5)
        .map(describeOccurrence);
      return {
        code: w.code,
        effect: EFFECTS[w.code.charAt(2)] ?? 'other',
        message: w.message,
        count: w.count,
        ...(examples.length ? { examples } : {}),
        ...(w.details ? { details: w.details } : {})
      };
    });
    // Each dropped feature is reported under exactly one DW1xx code.
    status.dropped_features = state.warnings
      .filter((w) => w.code.startsWith('DW1'))
      .reduce((sum, w) => sum + w.count, 0);
  }
  return status;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Sets the version a completed upload was built on, when it has one that can be read. */
export async function addParentVersion(
  httpRequest: HttpRequest,
  datasource: URL,
  status: UploadStatus,
  started: number
): Promise<void> {
  if (!status.version) return;
  const url = new URL(datasource);
  url.pathname += `/versions/${encodeURIComponent(status.version)}`;
  try {
    const response = await httpRequest(url.toString(), {
      signal: budget(started, READ_CUTOFF_MS)
    });
    if (!response.ok) return;
    const { parent_version } = (await response.json()) as {
      parent_version?: string | null;
    };
    if (parent_version) status.parent_version = parent_version;
  } catch {
    // Without it the result just offers no undo.
  }
}

export function describeUploadStatus(
  status: UploadStatus,
  waitedSeconds: number
): string {
  const subject = `Upload ${status.upload_id} to \`${status.datasource}\``;
  const reason = trimPeriod(status.error ?? 'no reason given');
  if (status.status === 'failed') {
    return `${subject} failed: ${reason}.`;
  }
  if (status.status === 'retry') {
    return (
      `${subject} hit a temporary ingestion error and was not retried: ${reason}. ` +
      'Upload the same data again to retry.'
    );
  }
  if (status.status !== 'completed') {
    return (
      `${subject} is still being ingested (status: ${status.status})` +
      (waitedSeconds > 0
        ? ` after ${plural(waitedSeconds, 'second')}. `
        : '. ') +
      'Check again with get_datasource_upload_tool and this upload_id.'
    );
  }

  const lines = [
    `${subject} completed: version ${status.version ?? 'unknown'}.`
  ];
  if (!status.warnings) {
    lines.push(
      "It didn't report whether any features were dropped or changed, so don't tell the user none were."
    );
  } else if (status.warnings.length === 0) {
    lines.push('Every feature was ingested unchanged.');
  } else {
    if (status.dropped_features) {
      lines.push(
        `${plural(status.dropped_features, 'feature')} ${status.dropped_features === 1 ? 'was' : 'were'} dropped and ${status.dropped_features === 1 ? "isn't" : "aren't"} in the version.`
      );
    }
    for (const w of status.warnings) {
      const examples = w.examples?.length
        ? ` For example: ${w.examples.join(', ')}.`
        : '';
      lines.push(
        `- ${w.code} (${w.effect}, ${w.count}): ${trimPeriod(w.message)}.${examples}`
      );
    }
  }
  if (status.parent_version) {
    lines.push(
      `To undo it, restore version ${status.parent_version} with restore_datasource_version_tool.`
    );
  }
  return lines.join('\n');
}

export function uploadResult(
  status: UploadStatus,
  text: string
): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    structuredContent: status,
    isError: status.status === 'failed' || status.status === 'retry'
  };
}

export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reads an upload's state until it is done or `deadline` passes. Reads at
 * least once, so a passed deadline returns the current state.
 */
export async function waitForUpload(params: {
  httpRequest: HttpRequest;
  /** The upload's state URL, with the access token. */
  url: URL;
  datasource: string;
  uploadId: string;
  /** When the tool call started, in ms. */
  started: number;
  /** When to stop waiting, in ms. */
  deadline: number;
  sleep: Sleep;
  errorMessage: (response: Response) => Promise<string>;
}): Promise<
  { state: ApiUploadState; waitedSeconds: number } | { error: string }
> {
  let interval = 1000;
  let notFound = 0;
  for (;;) {
    let response: Response;
    let state: ApiUploadState | undefined;
    try {
      response = await params.httpRequest(params.url.toString(), {
        signal: budget(params.started, READ_CUTOFF_MS)
      });
      if (response.ok) state = (await response.json()) as ApiUploadState;
    } catch (error) {
      const reason =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'it took too long'
          : error instanceof Error
            ? error.message
            : String(error);
      return {
        error: `Checking upload ${params.uploadId} failed (${trimPeriod(reason)}).`
      };
    }
    if (!state) {
      // Upload state is read eventually consistently, so a just-accepted upload can briefly be missing.
      if (response.status === 404 && notFound++ < 2) {
        await params.sleep(500);
        continue;
      }
      const message = await params.errorMessage(response);
      if (response.status === 404) {
        return {
          error: `No upload ${params.uploadId} for datasource \`${params.datasource}\`.`
        };
      }
      return {
        error: errorText(
          failure(
            `Checking upload ${params.uploadId}`,
            response,
            message,
            'datasources:read'
          )
        )
      };
    }
    const remaining = params.deadline - Date.now();
    if (TERMINAL.has(state.status) || remaining <= 0) {
      return {
        state,
        waitedSeconds: Math.round((Date.now() - params.started) / 1000)
      };
    }
    await params.sleep(Math.min(interval, remaining));
    interval = Math.min(interval + 500, 3000);
  }
}
