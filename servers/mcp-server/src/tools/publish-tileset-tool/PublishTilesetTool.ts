// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { ToolExecutionContext } from '../../utils/tracing.js';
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
  tilesetsUrl,
  workbenchUrl
} from '../shared/tilesets.js';
import { BILLING, COST_NOTE } from '../shared/tilesetPricing.js';
import { confirmInApp, requestSignal } from '../shared/confirmInApp.js';
import {
  describeJob,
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
  signal?: AbortSignal;
}

export class PublishTilesetTool extends MapboxApiBasedTool<
  typeof PublishTilesetInputSchema,
  typeof PublishTilesetOutputSchema
> {
  name = 'publish_tileset_tool';
  description =
    'Publishes a tileset, tiling its recipe so maps show its current datasources. Publishing is billed to the ' +
    "user's account, so the user must agree to the estimated cost first. Without quote_id the tool quotes the " +
    'cost in processing units (CU); where the app can ask the user directly, it does and publishes if they ' +
    'agree. Otherwise it publishes nothing and returns a quote_id: tell the user the cost, and only once they ' +
    `agree, call again with that quote_id. ${COST_NOTE} The job runs in the background: with a quote_id the ` +
    'tool waits up to wait_seconds for it, and after an in-app confirmation it returns once the job starts; ' +
    'check on a running job with get_tileset_job_tool.';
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
    accessToken: string,
    context: ToolExecutionContext
  ): Promise<CallToolResult> {
    const tileset = fullTilesetId(accessToken, input.tileset);
    if (!tileset) return errorResult(NO_ACCOUNT);
    const call = { tileset, accessToken, started: Date.now() };
    return input.quote_id
      ? this.publish(call, input.quote_id, input.wait_seconds)
      : this.quote({ ...call, signal: requestSignal(context) });
  }

  private request(call: Call, path: string, init: TracedRequestInit = {}) {
    return this.httpRequest(tilesetsUrl(call.accessToken, path).toString(), {
      ...init,
      signal: budget(call.started, MAX_WAIT_SECONDS * 1000)
    });
  }

  private async quote(call: Call): Promise<CallToolResult> {
    const name = `\`${call.tileset}\``;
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
        quote = ((await response.json()) ?? {}) as Quote;
      } catch (error) {
        return quoteFailed(name, trimPeriod(reasonOf(error)));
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
        return quoteFailed(name, 'the quote came back in an unexpected form');
      }
      const retryAfter = Number(quote.retry_after_ms);
      const wait = Math.max(
        Number.isFinite(retryAfter) ? retryAfter : 0,
        MIN_PLANNING_WAIT_MS
      );
      if (Date.now() + wait > deadline) {
        return result(
          { tileset: call.tileset, status: 'planning' },
          `The cost of publishing ${name} is still being worked out. Nothing was published; call again in a few seconds.`
        );
      }
      await this.sleep(wait);
    }
  }

  private async quoted(call: Call, quote: ReadyQuote): Promise<CallToolResult> {
    const running = await this.runningJob(call);
    const cost = (name: string) =>
      `Compute usage for publishing ${name} is estimated at ${quote.cu} CU.` +
      (quote.message ? ` ${trimPeriod(quote.message)}.` : '') +
      (running === 'unknown'
        ? ` It couldn't be checked whether a publish of ${name} is already running. Check its job history before the user agrees.`
        : running.id
          ? ` A publish of ${name} is already running (job ${running.id}); publishing again is billed again.`
          : '');
    const output: PublishTilesetOutput = {
      tileset: call.tileset,
      status: 'quoted',
      cu: quote.cu,
      quote_id: quote.id,
      message: quote.message,
      running_job_id: running === 'unknown' ? undefined : running.id,
      running_job_unknown: running === 'unknown' || undefined,
      workbench_url: workbenchUrl(call.tileset)
    };
    const name = `\`${call.tileset}\``;
    const url = workbenchUrl(call.tileset);
    const preview =
      url &&
      `see how the tileset will look before publishing in Data Workbench: ${url}`;
    switch (
      await confirmInApp(
        this.activeServer,
        [cost(call.tileset), BILLING, preview && `You can ${preview}`]
          .filter(Boolean)
          .join('\n\n'),
        'Publish and accept applicable charges',
        call.signal
      )
    ) {
      case 'confirmed':
        call.signal?.throwIfAborted();
        // The user may have taken most of the client's timeout to answer, so the publish gets a fresh
        // budget and returns once the job is accepted, leaving the wait to get_tileset_job_tool.
        return this.publish({ ...call, started: Date.now() }, quote.id, 0);
      case 'declined':
        return result(
          { ...output, status: 'declined', quote_id: undefined },
          `The user declined publishing ${name}; nothing was published.`
        );
      case 'unavailable':
      case 'failed':
        return result(
          output,
          `${cost(name)} Nothing was published. ${COST_NOTE}Ask the user to approve publishing. ` +
            `Call again with quote_id "${quote.id}" only once they agree.${preview ? ` The user can ${preview}` : ''}`
        );
    }
  }

  private async runningJob(call: Call): Promise<RunningJob> {
    try {
      // Deduplication can supersede newer queued jobs while an older publish keeps running.
      const response = await this.request(
        call,
        `${call.tileset}/jobs?limit=10`
      );
      if (response.status === 404) return {};
      if (!response.ok) return 'unknown';
      const jobs = (await response.json()) as ApiJob[];
      const running = jobs.find((job) => !toJob(call.tileset, job).done);
      if (running) return { id: running.id };
      const allSuperseded = jobs.every((job) => job.stage === 'superseded');
      return allSuperseded && response.headers.has('link') ? 'unknown' : {};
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
    if (response.status === 503) {
      return errorResult(
        `Nothing was published: ${name} couldn't be published right now (${trimPeriod(await tilesetsErrorMessage(response))}). ` +
          'Get a new quote in a little while and confirm its cost with the user.'
      );
    }
    if (response.status >= 500) {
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
    let body: { jobId?: unknown; version?: string } | null;
    try {
      body = (await response.json()) as typeof body;
    } catch (error) {
      return unknownOutcome(name, reasonOf(error));
    }
    const { jobId, version } = body ?? {};
    if (jobId === null) {
      return result(
        { tileset: call.tileset, status: 'no_work' },
        `Nothing to publish: maps already show version ${version} of ${name}.`
      );
    }
    if (typeof jobId !== 'string' || !jobId) {
      return unknownOutcome(name, 'the response named no job');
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
        `${describeJob(job)}${openHint(call.tileset)}`
      ),
      isError: job.stage === 'failed'
    };
  }
}

function openHint(tileset: string): string {
  const url = workbenchUrl(tileset);
  return url ? ` It's also in Data Workbench: ${url}` : '';
}

function quoteFailed(name: string, reason: string): CallToolResult {
  return errorResult(
    `Couldn't get a quote for publishing ${name} (${reason}). Nothing was published; call again in a few seconds.`
  );
}

function unknownOutcome(name: string, reason: string): CallToolResult {
  return errorResult(
    `It's unknown whether publishing ${name} started (${trimPeriod(reason)}). Check its latest job with ` +
      "get_tileset_tool before publishing again, so the user isn't billed twice."
  );
}

const result = (output: PublishTilesetOutput, text: string) =>
  okResult(text, output);
