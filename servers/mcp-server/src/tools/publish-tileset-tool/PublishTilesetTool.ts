// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest, TracedRequestInit } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
  okResult,
  reasonOf,
  trimPeriod
} from '../shared/apiResults.js';
import {
  MAX_WAIT_SECONDS,
  budget,
  defaultSleep,
  type Sleep
} from '../shared/callBudget.js';
import {
  READ_SCOPES,
  WRITE_SCOPES,
  fullTilesetId,
  noTileset,
  tilesetsErrorMessage,
  tilesetsUrl
} from '../shared/tilesets.js';
import {
  describeJob,
  latestJobPath,
  publishStatus,
  toJob,
  waitForJob,
  type ApiJob
} from '../shared/tilesetJobs.js';
import {
  PublishTilesetInputSchema,
  type PublishTilesetInput
} from './PublishTilesetTool.input.schema.js';
import {
  PublishTilesetOutputSchema,
  type PublishTilesetOutput
} from './PublishTilesetTool.output.schema.js';

interface Quote {
  status?: string;
  cu?: number;
  id?: string;
  message?: string;
  retry_after_ms?: number;
}

type ReadyQuote = { cu: number; id: string; message?: string };

const MIN_PLANNING_WAIT_MS = 500;

type RunningJob = { id?: string } | 'unknown';

interface Call {
  tileset: string;
  accessToken: string;
  started: number;
}

export class PublishTilesetTool extends MapboxApiBasedTool<
  typeof PublishTilesetInputSchema,
  typeof PublishTilesetOutputSchema
> {
  name = 'publish_tileset_tool';
  description =
    'Publishes a tileset, tiling its recipe so maps show its current datasources. Publishing is billed to the ' +
    "user's account in processing units (CU), so it takes two calls: without quote_id it returns the estimated " +
    'CU and a quote_id and publishes nothing; tell the user the cost, and only once they agree, call again ' +
    'with that quote_id. The job runs in the background: the tool waits up to wait_seconds, then returns its ' +
    'status; check on it later with get_tileset_job_tool.';
  annotations = {
    title: 'Publish Tileset',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  };

  private readonly sleep: Sleep;

  constructor({
    httpRequest,
    sleep = defaultSleep
  }: {
    httpRequest: HttpRequest;
    sleep?: Sleep;
  }) {
    super({
      inputSchema: PublishTilesetInputSchema,
      outputSchema: PublishTilesetOutputSchema,
      httpRequest
    });
    this.sleep = sleep;
  }

  protected async execute(
    input: PublishTilesetInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const tileset = fullTilesetId(accessToken, input.tileset);
    if (!tileset) return errorResult(NO_ACCOUNT);
    const call = { tileset, accessToken, started: Date.now() };
    return input.quote_id
      ? this.publish(call, input.quote_id, input.wait_seconds)
      : this.quote(call);
  }

  private request(call: Call, path: string, init: TracedRequestInit = {}) {
    return this.httpRequest(tilesetsUrl(call.accessToken, path).toString(), {
      ...init,
      signal: budget(call.started, MAX_WAIT_SECONDS * 1000)
    });
  }

  private async quote(call: Call): Promise<CallToolResult> {
    const name = `\`${call.tileset}\``;
    const retryLater = (why: string) =>
      result(
        { tileset: call.tileset, status: 'planning' },
        `No quote for publishing ${name} yet (${why}). Nothing was published; call again in a few seconds.`
      );
    const deadline = call.started + MAX_WAIT_SECONDS * 1000;
    for (;;) {
      let response: Response;
      let quote: Quote;
      try {
        response = await this.request(call, `${call.tileset}/quote`, {
          method: 'POST',
          retrySafe: true
        });
        if (response.status === 404) return noTileset(call.tileset);
        if (!response.ok) {
          return failure(
            `Quoting a publish of ${name}`,
            response,
            await tilesetsErrorMessage(response),
            READ_SCOPES
          );
        }
        quote = (await response.json()) as Quote;
      } catch (error) {
        return retryLater(trimPeriod(reasonOf(error)));
      }
      const { status, cu, id, message } = quote;
      if (status === 'ready' && typeof cu === 'number' && id) {
        return this.quoted(call, { cu, id, message });
      }
      if (status === 'no_work') {
        return result(
          {
            tileset: call.tileset,
            status: 'no_work',
            cu: 0,
            message
          },
          `Nothing to publish: maps already show ${name}'s current recipe and data.`
        );
      }
      if (status !== 'planning') {
        return retryLater('the quote came back in an unexpected form');
      }
      const wait = Math.max(quote.retry_after_ms || 0, MIN_PLANNING_WAIT_MS);
      if (Date.now() + wait > deadline) {
        return retryLater('the cost is still being worked out');
      }
      await this.sleep(wait);
    }
  }

  private async quoted(call: Call, quote: ReadyQuote): Promise<CallToolResult> {
    const name = `\`${call.tileset}\``;
    const running = await this.runningJob(call);
    const note = quote.message ? ` ${trimPeriod(quote.message)}.` : '';
    const warning =
      running === 'unknown'
        ? ` It couldn't be checked whether a publish of ${name} is already running; check with get_tileset_tool before the user agrees.`
        : running.id
          ? ` A publish of ${name} is already running (job ${running.id}); publishing again is billed again.`
          : '';
    return result(
      {
        tileset: call.tileset,
        status: 'quoted',
        cu: quote.cu,
        quote_id: quote.id,
        message: quote.message,
        running_job_id: running === 'unknown' ? undefined : running.id,
        running_job_unknown: running === 'unknown' || undefined
      },
      `Publishing ${name} is estimated at ${quote.cu} CU, billed to the account.${note}${warning} Nothing ` +
        `was published. Tell the user the cost; only once they agree, call again with quote_id "${quote.id}".`
    );
  }

  private async runningJob(call: Call): Promise<RunningJob> {
    try {
      const response = await this.request(call, latestJobPath(call.tileset));
      if (response.status === 404) return {};
      if (!response.ok) return 'unknown';
      const [latest] = (await response.json()) as ApiJob[];
      return latest && !toJob(call.tileset, latest).done
        ? { id: latest.id }
        : {};
    } catch {
      return 'unknown';
    }
  }

  private async publish(
    call: Call,
    quoteId: string,
    waitSeconds: number
  ): Promise<CallToolResult> {
    const name = `\`${call.tileset}\``;
    let response: Response;
    try {
      response = await this.request(call, `${call.tileset}/publish`, {
        method: 'POST',
        headers: { 'If-Match': `"${quoteId}"` }
      });
    } catch (error) {
      return unknownOutcome(name, reasonOf(error));
    }
    if (response.status === 404) return noTileset(call.tileset);
    if (response.status === 412) {
      return errorResult(
        `Nothing was published: the quote no longer matches ${name}. Its recipe or data changed, or another ` +
          'publish ran, since the quote. Get a new quote and confirm its cost with the user.'
      );
    }
    // The API documents a 503 as nothing published; any other 5xx may come after the job was submitted.
    if (response.status >= 500 && response.status !== 503) {
      return unknownOutcome(name, await tilesetsErrorMessage(response));
    }
    if (!response.ok) {
      return failure(
        `Publishing ${name}`,
        response,
        await tilesetsErrorMessage(response),
        WRITE_SCOPES
      );
    }
    let body: { jobId?: string | null; version?: string };
    try {
      body = (await response.json()) as typeof body;
    } catch (error) {
      return unknownOutcome(name, reasonOf(error));
    }
    const { jobId, version } = body;
    if (jobId === undefined) {
      return unknownOutcome(name, 'the response named no job');
    }
    if (jobId === null) {
      return result(
        { tileset: call.tileset, status: 'no_work' },
        `Nothing to publish: maps already show version ${version} of ${name}.`
      );
    }

    const job = await waitForJob({
      httpRequest: this.httpRequest,
      accessToken: call.accessToken,
      tileset: call.tileset,
      jobId,
      started: call.started,
      deadline: call.started + waitSeconds * 1000,
      sleep: this.sleep
    });
    const submitted: PublishTilesetOutput = {
      tileset: call.tileset,
      status: 'publishing',
      job_id: jobId
    };
    if ('error' in job) {
      return result(
        submitted,
        `Publishing ${name} started as job ${jobId}. ${job.error} Check on it with get_tileset_job_tool; ` +
          "don't publish again."
      );
    }
    return {
      ...result(
        { ...submitted, status: publishStatus(job), job },
        describeJob(job)
      ),
      isError: job.stage === 'failed'
    };
  }
}

function unknownOutcome(name: string, reason: string): CallToolResult {
  return errorResult(
    `It's unknown whether publishing ${name} started (${trimPeriod(reason)}). Check its latest job with ` +
      "get_tileset_tool before publishing again, so the user isn't billed twice."
  );
}

const result = (output: PublishTilesetOutput, text: string) =>
  okResult(text, output);
