// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { NO_ACCOUNT, errorResult, failure } from '../shared/apiResults.js';
import { datasourcesUrl } from '../shared/datasources.js';
import {
  RestoreDatasourceVersionInputSchema,
  type RestoreDatasourceVersionInput
} from './RestoreDatasourceVersionTool.input.schema.js';
import {
  RestoreDatasourceVersionOutputSchema,
  type RestoreDatasourceVersionOutput
} from './RestoreDatasourceVersionTool.output.schema.js';

export class RestoreDatasourceVersionTool extends MapboxApiBasedTool<
  typeof RestoreDatasourceVersionInputSchema,
  typeof RestoreDatasourceVersionOutputSchema
> {
  name = 'restore_datasource_version_tool';
  description =
    "Makes one of the user's datasources serve an earlier version again, for example to undo an upload by " +
    "restoring the upload's parent_version. Use a version the user named or an earlier result reported; if " +
    "there is none, ask the user which version they mean rather than searching the datasource's history. The " +
    'result names the version it replaced, so a restore can itself be reversed. Restore only when the user asked ' +
    'to: it changes what everyone using the datasource sees right away.';
  annotations = {
    title: 'Restore Datasource Version',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: RestoreDatasourceVersionInputSchema,
      outputSchema: RestoreDatasourceVersionOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: RestoreDatasourceVersionInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const base = datasourcesUrl(accessToken, `/${input.datasource}`);
    if (!base) return errorResult(NO_ACCOUNT);
    const name = `\`${input.datasource}\``;

    const detailResponse = await this.httpRequest(base.toString());
    if (detailResponse.status === 404) {
      return errorResult(`No datasource ${name}.`);
    }
    if (!detailResponse.ok) {
      return failure(
        `Looking up datasource ${name}`,
        detailResponse,
        await this.getErrorMessage(detailResponse),
        'datasources:read'
      );
    }
    const detail = (await detailResponse.json()) as {
      branches?: { name: string; version: string }[];
    };
    const current = detail.branches?.find((b) => b.name === 'main')?.version;
    if (!current) {
      return errorResult(
        `${name} holds no data yet, so there is nothing to restore.`
      );
    }

    const target = input.version;
    if (target === current) {
      const output: RestoreDatasourceVersionOutput = {
        datasource: input.datasource,
        version: current,
        replaced_version: current
      };
      return {
        content: [
          { type: 'text', text: `${name} already serves version ${current}.` }
        ],
        structuredContent: output,
        isError: false
      };
    }

    const branchUrl = new URL(base);
    branchUrl.pathname += '/branches/main';
    const response = await this.httpRequest(branchUrl.toString(), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: target })
    });
    if (response.status === 404) {
      return errorResult(
        `${name} has no version ${target}. ${name} still serves version ${current}.`
      );
    }
    if (!response.ok) {
      return failure(
        `Restoring version ${target} of ${name}`,
        response,
        await this.getErrorMessage(response),
        'datasources:write'
      );
    }

    const output: RestoreDatasourceVersionOutput = {
      datasource: input.datasource,
      version: target,
      replaced_version: current
    };
    return {
      content: [
        {
          type: 'text',
          text: `${name} now serves version ${target} instead of ${current}. To reverse this, restore version ${current}.`
        }
      ],
      structuredContent: output,
      isError: false
    };
  }
}
