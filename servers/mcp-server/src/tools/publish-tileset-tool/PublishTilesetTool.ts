// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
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
  describeJob,
  fullTilesetId,
  noTileset,
  tilesetsErrorMessage,
  tilesetsUrl,
  toJob,
  waitForJob,
  type ApiJob
} from '../shared/tilesets.js';
import {
  PublishTilesetInputSchema,
  type PublishTilesetInput
} from './PublishTilesetTool.input.schema.js';
import {
  PublishTilesetOutputSchema,
  type PublishTilesetOutput
} from './PublishTilesetTool.output.schema.js';

type Quote =
  | { status: 'ready'; cu: number; id: string; message?: string }
  | { status: 'no_work'; message: string }
  | { status: 'planning'; retry_after_ms: number };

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
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const started = Date.now();
    return input.quote_id
      ? this.publish(
          id,
          input.quote_id,
          input.wait_seconds,
          accessToken,
          started
        )
      : this.quote(id, accessToken, started);
  }

  private async quote(
    id: string,
    accessToken: string,
    started: number
  ): Promise<CallToolResult> {
    const deadline = started + MAX_WAIT_SECONDS * 1000;
    for (;;) {
      const response = await this.httpRequest(
        tilesetsUrl(accessToken, `${id}/quote`).toString(),
        {
          method: 'POST',
          retrySafe: true,
          signal: budget(started, MAX_WAIT_SECONDS * 1000)
        }
      );
      if (response.status === 404) return noTileset(id);
      if (!response.ok) {
        return failure(
          `Quoting a publish of \`${id}\``,
          response,
          await tilesetsErrorMessage(response),
          READ_SCOPES
        );
      }
      const quote = (await response.json()) as Quote;
      if (quote.status === 'ready') {
        const note = quote.message ? ` ${trimPeriod(quote.message)}.` : '';
        const running = await this.runningJob(id, accessToken, started);
        const warning = running
          ? ` A publish of \`${id}\` is already running (job ${running}); publishing again is billed again.`
          : '';
        return result(
          {
            tileset: id,
            status: 'quoted',
            cu: quote.cu,
            quote_id: quote.id,
            message: quote.message,
            running_job_id: running
          },
          `Publishing \`${id}\` is estimated at ${quote.cu} CU, billed to the account.${note}${warning} Nothing ` +
            `was published. Tell the user the cost; only once they agree, call again with quote_id "${quote.id}".`
        );
      }
      if (quote.status === 'no_work') {
        return result(
          { tileset: id, status: 'no_work', cu: 0, message: quote.message },
          `Nothing to publish: maps already show \`${id}\`'s current recipe and data.`
        );
      }
      const wait = quote.retry_after_ms;
      if (Date.now() + wait > deadline) {
        return result(
          { tileset: id, status: 'planning' },
          `The cost of publishing \`${id}\` is still being worked out. Call again in a few seconds.`
        );
      }
      await this.sleep(wait);
    }
  }

  /** The latest job, if it is still running; a failed read just leaves out the warning. */
  private async runningJob(
    id: string,
    accessToken: string,
    started: number
  ): Promise<string | undefined> {
    try {
      const response = await this.httpRequest(
        tilesetsUrl(accessToken, `${id}/jobs?limit=1`).toString(),
        { signal: budget(started, MAX_WAIT_SECONDS * 1000) }
      );
      if (!response.ok) return undefined;
      const [latest] = (await response.json()) as ApiJob[];
      return latest && !toJob(id, latest).done ? latest.id : undefined;
    } catch {
      return undefined;
    }
  }

  private async publish(
    id: string,
    quoteId: string,
    waitSeconds: number,
    accessToken: string,
    started: number
  ): Promise<CallToolResult> {
    let response: Response;
    try {
      response = await this.httpRequest(
        tilesetsUrl(accessToken, `${id}/publish`).toString(),
        {
          method: 'POST',
          headers: { 'If-Match': `"${quoteId}"` },
          signal: budget(started, MAX_WAIT_SECONDS * 1000)
        }
      );
    } catch (error) {
      return unknownOutcome(
        id,
        error instanceof Error ? error.message : String(error)
      );
    }
    if (response.status === 404) return noTileset(id);
    if (response.status === 412) {
      return errorResult(
        `Nothing was published: the quote no longer matches \`${id}\`. Its recipe or data changed, or another ` +
          'publish ran, since the quote. Get a new quote and confirm its cost with the user.'
      );
    }
    // The API documents a 503 as nothing published; any other 5xx may come after the job was submitted.
    if (response.status >= 500 && response.status !== 503) {
      return unknownOutcome(id, await tilesetsErrorMessage(response));
    }
    if (!response.ok) {
      return failure(
        `Publishing \`${id}\``,
        response,
        await tilesetsErrorMessage(response),
        WRITE_SCOPES
      );
    }
    const body = (await response.json()) as {
      jobId: string | null;
      version?: string;
    };
    if (!body.jobId) {
      return result(
        { tileset: id, status: 'no_work' },
        `Nothing to publish: maps already show version ${body.version} of \`${id}\`.`
      );
    }

    const job = await waitForJob({
      httpRequest: this.httpRequest,
      accessToken,
      tileset: id,
      jobId: body.jobId,
      started,
      deadline: started + waitSeconds * 1000,
      sleep: this.sleep
    });
    if ('error' in job) {
      return result(
        { tileset: id, status: 'submitted', job_id: body.jobId },
        `Publishing \`${id}\` started as job ${body.jobId}. ${job.error} Check on it with get_tileset_job_tool; don't publish again.`
      );
    }
    return {
      ...result(
        { tileset: id, status: 'submitted', job_id: job.job_id, job },
        describeJob(job)
      ),
      isError: job.stage === 'failed'
    };
  }
}

function unknownOutcome(id: string, reason: string): CallToolResult {
  return errorResult(
    `It's unknown whether publishing \`${id}\` started (${trimPeriod(reason)}). Check its latest job with ` +
      "get_tileset_tool before publishing again, so the user isn't billed twice."
  );
}

function result(output: PublishTilesetOutput, text: string): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    structuredContent: output,
    isError: false
  };
}
