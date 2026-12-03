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
  GetDatasourceInputSchema,
  type GetDatasourceInput
} from './GetDatasourceTool.input.schema.js';
import {
  GetDatasourceOutputSchema,
  type Field,
  type GetDatasourceOutput
} from './GetDatasourceTool.output.schema.js';

const MAX_VALUES = 10;

type ApiField = Field & { values_truncated?: boolean };

function describeField(field: Field): string {
  const parts = [field.type];
  if (field.null_count > 0) parts.push(`${field.null_count} without a value`);
  if (field.min !== undefined && field.max !== undefined) {
    parts.push(`${field.min} to ${field.max}`);
  }
  const common = field.values
    ?.map((v) => `${JSON.stringify(v.value)} (${v.count})`)
    .join(', ');
  return `- ${field.name}: ${parts.join(', ')}${common ? `; most common: ${common}` : ''}`;
}

export class GetDatasourceTool extends MapboxApiBasedTool<
  typeof GetDatasourceInputSchema,
  typeof GetDatasourceOutputSchema
> {
  name = 'get_datasource_tool';
  description =
    "Describes one of the user's datasources: its feature count, bounding box, geometry types, and " +
    'every property with its type, range, and most common values. Call it before ' +
    'query_datasource_tool to learn the exact property names and values a filter or select needs, ' +
    "instead of guessing them, and to check that the data can answer the user's question.";
  annotations = {
    title: 'Get Datasource',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: GetDatasourceInputSchema,
      outputSchema: GetDatasourceOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: GetDatasourceInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const id = encodeURIComponent(input.datasource);
    const action = `Describing datasource ${input.datasource}`;
    let version = input.version;
    if (!version) {
      const url = datasourcesUrl(accessToken, `/${id}`);
      if (!url) return errorResult(NO_ACCOUNT);
      const response = await this.httpRequest(url.toString());
      if (!response.ok) {
        return failure(
          action,
          response.status,
          await this.getErrorMessage(response),
          'datasources:read'
        );
      }
      const { branches } = (await response.json()) as {
        branches?: { name: string; version: string }[];
      };
      version = branches?.find((b) => b.name === 'main')?.version;
      if (!version) {
        return errorResult(`Datasource ${input.datasource} has no data yet.`);
      }
    }

    const url = datasourcesUrl(
      accessToken,
      `/${id}/versions/${encodeURIComponent(version)}`
    );
    if (!url) return errorResult(NO_ACCOUNT);
    const response = await this.httpRequest(url.toString());
    if (!response.ok) {
      return failure(
        action,
        response.status,
        await this.getErrorMessage(response),
        'datasources:read'
      );
    }
    const detail = (await response.json()) as GetDatasourceOutput & {
      fields?: ApiField[];
    };

    const output: GetDatasourceOutput = {
      id: detail.id,
      display_name: detail.display_name ?? null,
      version: detail.version,
      feature_count: detail.feature_count,
      bbox: detail.bbox,
      geometry_types: detail.geometry_types ?? {},
      fields: (detail.fields ?? []).map(
        ({ name, type, null_count, min, max, values }) => ({
          name,
          type,
          null_count,
          min,
          max,
          // Values that each occur once, like IDs, say nothing about what to filter on.
          values: values?.some((v) => v.count > 1)
            ? values.slice(0, MAX_VALUES)
            : undefined
        })
      )
    };

    const geometry = Object.entries(output.geometry_types)
      .map(([type, count]) => `${count} ${type}`)
      .join(', ');
    const text = [
      `Datasource ${output.id}${output.display_name ? ` "${output.display_name}"` : ''}, version ${output.version}`,
      `${output.feature_count} features (${geometry || 'no geometry'})` +
        (output.bbox ? `, within [${output.bbox.join(', ')}]` : ''),
      output.fields.length > 0
        ? `Properties:\n${output.fields.map(describeField).join('\n')}`
        : 'No properties.'
    ].join('\n');

    return {
      content: [{ type: 'text', text }],
      structuredContent: output,
      isError: false
    };
  }
}
