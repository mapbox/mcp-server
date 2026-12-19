// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { NO_ACCOUNT, errorResult } from '../shared/apiResults.js';
import { datasourcesUrl } from '../shared/datasources.js';
import {
  addParentVersion,
  describeUploadStatus,
  toUploadStatus,
  uploadResult,
  waitForUpload
} from '../shared/datasourceUploads.js';
import { defaultSleep, type Sleep } from '../shared/callBudget.js';
import {
  GetDatasourceUploadInputSchema,
  type GetDatasourceUploadInput
} from './GetDatasourceUploadTool.input.schema.js';
import { GetDatasourceUploadOutputSchema } from './GetDatasourceUploadTool.output.schema.js';

export class GetDatasourceUploadTool extends MapboxApiBasedTool<
  typeof GetDatasourceUploadInputSchema,
  typeof GetDatasourceUploadOutputSchema
> {
  name = 'get_datasource_upload_tool';
  description =
    'Checks on an upload that upload_datasource_tool returned before ingestion finished. Waits up to ' +
    'wait_seconds for it to finish, then returns its status, the version it produced, and any features ' +
    'that were dropped or changed on the way in.';
  annotations = {
    title: 'Get Datasource Upload',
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
      inputSchema: GetDatasourceUploadInputSchema,
      outputSchema: GetDatasourceUploadOutputSchema,
      httpRequest
    });
    this.sleep = sleep;
  }

  protected async execute(
    input: GetDatasourceUploadInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const base = datasourcesUrl(accessToken, `/${input.datasource}`);
    if (!base) return errorResult(NO_ACCOUNT);
    const url = new URL(base);
    url.pathname += `/uploads/${input.upload_id}`;

    const started = Date.now();
    const waited = await waitForUpload({
      httpRequest: this.httpRequest,
      url,
      datasource: input.datasource,
      uploadId: input.upload_id,
      started,
      deadline: started + input.wait_seconds * 1000,
      sleep: this.sleep,
      errorMessage: (r) => this.getErrorMessage(r)
    });
    if ('error' in waited) return errorResult(waited.error);

    const status = toUploadStatus(input.datasource, waited.state);
    await addParentVersion(this.httpRequest, base, status, started);
    return uploadResult(
      status,
      describeUploadStatus(status, waited.waitedSeconds)
    );
  }
}
