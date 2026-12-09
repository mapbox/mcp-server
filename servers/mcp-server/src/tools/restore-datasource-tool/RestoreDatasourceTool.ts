// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  datasourcesUrl,
  errorResult,
  failure
} from '../shared/datasources.js';
import {
  RestoreDatasourceInputSchema,
  type RestoreDatasourceInput
} from './RestoreDatasourceTool.input.schema.js';
import {
  RestoreDatasourceOutputSchema,
  type RestoreDatasourceOutput
} from './RestoreDatasourceTool.output.schema.js';

export class RestoreDatasourceTool extends MapboxApiBasedTool<
  typeof RestoreDatasourceInputSchema,
  typeof RestoreDatasourceOutputSchema
> {
  name = 'restore_datasource_tool';
  description =
    "Makes one of the user's datasources serve an earlier version again. Without a version, it undoes the " +
    'latest change, such as an upload. With one, it restores that version: use a version the user named or an ' +
    'earlier result reported, and ask the user rather than stepping back through versions to search for one. ' +
    'The result names the version it replaced, so a restore can itself be reversed.';
  annotations = {
    title: 'Restore Datasource',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: RestoreDatasourceInputSchema,
      outputSchema: RestoreDatasourceOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: RestoreDatasourceInput,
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

    let target = input.version;
    if (target === undefined) {
      const versionUrl = new URL(base);
      versionUrl.pathname += `/versions/${current}`;
      const versionResponse = await this.httpRequest(versionUrl.toString());
      if (!versionResponse.ok) {
        return failure(
          `Looking up version ${current} of ${name}`,
          versionResponse,
          await this.getErrorMessage(versionResponse),
          'datasources:read'
        );
      }
      const { parent_version } = (await versionResponse.json()) as {
        parent_version?: string | null;
      };
      if (!parent_version) {
        return errorResult(
          `${name} is at its first version, ${current}, so there is no earlier change to undo.`
        );
      }
      target = parent_version;
    }
    if (target === current) {
      return {
        content: [
          { type: 'text', text: `${name} already serves version ${current}.` }
        ],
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
        `${name} has no version ${target}, or it is no longer kept. ${name} still serves version ${current}.`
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

    const output: RestoreDatasourceOutput = {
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
