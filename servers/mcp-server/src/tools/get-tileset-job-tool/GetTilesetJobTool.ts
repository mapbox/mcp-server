// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { NO_ACCOUNT, errorResult } from '../shared/apiResults.js';
import { defaultSleep, type Sleep } from '../shared/callBudget.js';
import { JobSchema, jobResult, waitForJob } from '../shared/tilesetJobs.js';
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
    'Checks on a tileset publish job that was still running when publish_tileset_tool returned: its stage, ' +
    'the version it publishes, the CU it used, and any errors.';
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
    return 'error' in job ? errorResult(job.error) : jobResult(job);
  }
}
