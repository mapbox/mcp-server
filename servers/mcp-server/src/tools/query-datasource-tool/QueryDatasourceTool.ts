// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { errorResult, retryHint } from '../shared/datasources.js';
import {
  QueryDatasourceInputSchema,
  type QueryDatasourceInput
} from './QueryDatasourceTool.input.schema.js';
import {
  QueryDatasourceOutputSchema,
  type QueryDatasourceOutput
} from './QueryDatasourceTool.output.schema.js';

// Docs: https://docs.mapbox.com/api/maps/spatial-query/

// A page of full geometries can run to megabytes, more than a model can use.
export const MAX_RESPONSE_BYTES = 100_000;
const MAX_ERROR_CHARS = 16_000;

/** The body as text, or undefined once it passes `maxBytes`, unread beyond that. */
async function readCapped(
  response: Response,
  maxBytes: number
): Promise<string | undefined> {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return undefined;
  }
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class QueryDatasourceTool extends MapboxApiBasedTool<
  typeof QueryDatasourceInputSchema,
  typeof QueryDatasourceOutputSchema
> {
  name = 'query_datasource_tool';
  description =
    "Queries one of the user's datasources with the Mapbox Spatial Query API: the features in an area " +
    '(bbox, intersects, covers, covered_by) or closest to a geometry (within_distance), optionally ' +
    'filtered on their properties. Returns a GeoJSON FeatureCollection. Use it to answer questions ' +
    "about the user's own uploaded data, such as which features are in a place, near a point, or " +
    'have some property. Call get_datasource_tool first for exact property names. Results page: ' +
    'while _mbx.continue is present, more features may match; repeat the query with it as continue. ' +
    'Errors explain each problem, and list valid property names when one is unknown.';
  annotations = {
    title: 'Query Datasource',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: QueryDatasourceInputSchema,
      outputSchema: QueryDatasourceOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: QueryDatasourceInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const url = new URL(
      'db/v1/spatialquery',
      MapboxApiBasedTool.mapboxApiEndpoint
    );
    url.searchParams.set('access_token', accessToken);
    if (input.continue) url.searchParams.set('continue', input.continue);

    const body = {
      datasource: { id: input.datasource, version: input.version },
      spatial: input.spatial,
      filter: input.filter,
      result: input.result
    };
    const response = await this.httpRequest(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      // The API's problem details say what to fix, so the model gets them whole.
      // A proxy's error page can be large; problem details never are.
      const text = (await response.text()).slice(0, MAX_ERROR_CHARS);
      return errorResult(
        `Query failed (HTTP ${response.status}): ${text}${retryHint(response)}`
      );
    }
    const text = await readCapped(response, MAX_RESPONSE_BYTES);
    if (text === undefined) {
      return errorResult(
        `The matching features are too large to return (over ${MAX_RESPONSE_BYTES / 1000} KB). ` +
          'Repeat the query with result.geometry "none" or "bbox_center", fewer properties in result.select, ' +
          'or a smaller result.limit.'
      );
    }

    return {
      content: [{ type: 'text', text }],
      structuredContent: JSON.parse(text) as QueryDatasourceOutput,
      isError: false
    };
  }
}
