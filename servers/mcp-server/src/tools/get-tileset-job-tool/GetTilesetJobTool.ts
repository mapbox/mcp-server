// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { NO_ACCOUNT, errorResult, okResult } from '../shared/apiResults.js';
import { defaultSleep, type Sleep } from '../shared/callBudget.js';
import { JobSchema, describeJob, waitForJob } from '../shared/tilesetJobs.js';
import { fullTilesetId } from '../shared/tilesets.js';
import {
  GetTilesetJobInputSchema,
  type GetTilesetJobInput
} from './GetTilesetJobTool.input.schema.js';

export class GetTilesetJobTool extends MapboxApiBasedTool<
  typeof GetTilesetJobInputSchema,
  typeof JobSchema
> {
  name = 'get_tileset_job_tool';
  description =
    'Checks a publish job by ID and reports its stage, version, CU used and any errors. ' +
    'Use a job ID from publish_tileset_tool or get_tileset_tool.';
  annotations = {
    title: 'Get Tileset Job',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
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
      inputSchema: GetTilesetJobInputSchema,
      outputSchema: JobSchema,
      httpRequest
    });
    this.sleep = sleep;
  }

  protected async execute(
    input: GetTilesetJobInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const started = Date.now();
    const job = await waitForJob({
      httpRequest: this.httpRequest,
      accessToken,
      tileset: id,
      jobId: input.job_id,
      started,
      deadline: started + input.wait_seconds * 1000,
      sleep: this.sleep
    });
    if ('error' in job) return errorResult(job.error);
    return {
      ...okResult(describeJob(job, { includeMapHint: true }), job),
      isError: job.stage === 'failed'
    };
  }
}
