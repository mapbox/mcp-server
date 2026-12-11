// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import { errorResult, retryHint } from '../shared/datasources.js';
import { summarize, summaryText } from './summarize.js';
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
export const MAX_RAW_BYTES = 100_000;
// Bounds memory while a page is read and summarized.
export const MAX_SUMMARY_BYTES = 5_000_000;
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
    "filtered on their properties. Use it to answer questions about the user's own uploaded data. " +
    'Call get_datasource_tool first for exact property names and values.\n\n' +
    'Returns a summary by default: how many features this page returned, stats over them (min, max and ' +
    'mean of numbers; the most common values of other properties), and a sample of up to 50 with an ' +
    'approximate [longitude, latitude] each (its bounding-box center). That answers most questions: counts, what is typical, ' +
    'which places. Pass raw: true only when you need the GeoJSON itself, such as exact geometries or ' +
    "every feature's properties for another tool. Raw results are capped at 100 KB, so narrow them " +
    'with result.geometry, result.select and result.limit. result.geometry applies only with raw: a ' +
    'summary always uses bounding-box centers, unless it is "none".\n\n' +
    '- To query the whole datasource, use bbox [-180, -90, 180, 90], not the bbox from ' +
    'get_datasource_tool: features on its edge can be missed.\n' +
    '- Matches come in no meaningful order: the first N are not the top N. For the highest or lowest ' +
    'value, read min and max from get_datasource_tool and filter for it.\n' +
    '- A page holds up to result.limit features (default 100, at most 1000). While the result says more ' +
    'may match, repeat the query unchanged with continue; a count is only complete once no continue ' +
    'is left. To count many matches, use result.geometry "none", result.select [] and result.limit ' +
    "1000, and add up each page's count.\n" +
    '- within_distance returns the nearest matches, closest first, and does not page. With ' +
    'distance_cutoff, matches are complete only up to that distance.\n' +
    '- Filter only on properties get_datasource_tool marks filterable. There is no to-number: numbers ' +
    'stored as text compare as text, so match them with an in list of exact values.\n' +
    '- Errors explain each problem and list valid names and values: fix the query from them rather ' +
    'than giving up.';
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
      // A summary needs only each feature's center, which the API computes far cheaper than full geometry.
      result: input.raw
        ? input.result
        : {
            ...input.result,
            geometry: input.result?.geometry === 'none' ? 'none' : 'bbox_center'
          }
    };
    const response = await this.httpRequest(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      // A query only reads, so a failed one can be sent again.
      retrySafe: true
    });

    if (!response.ok) {
      // The API's problem details say what to fix, so the model gets them whole.
      // A proxy's error page can be large; problem details never are.
      const text = (await response.text()).slice(0, MAX_ERROR_CHARS);
      return errorResult(
        `Query failed (HTTP ${response.status}): ${text}${retryHint(response)}`
      );
    }
    const maxBytes = input.raw ? MAX_RAW_BYTES : MAX_SUMMARY_BYTES;
    const text = await readCapped(response, maxBytes);
    if (text === undefined) {
      return errorResult(
        `The matching features are too large to ${input.raw ? 'return' : 'read'} ` +
          `(over ${maxBytes / 1000} KB). Repeat the query with result.geometry ` +
          `${input.raw ? '"none" or "bbox_center"' : '"none"'}, fewer properties in result.select, ` +
          'or a smaller result.limit.'
      );
    }
    let page: QueryDatasourceOutput;
    try {
      page = JSON.parse(text) as QueryDatasourceOutput;
    } catch {
      return errorResult(
        "The Spatial Query API's response couldn't be read. Try the query again."
      );
    }
    if (input.raw) {
      return {
        content: [{ type: 'text', text }],
        structuredContent: page,
        isError: false
      };
    }
    const summary = summarize(page);
    return {
      content: [{ type: 'text', text: summaryText(summary) }],
      structuredContent: summary,
      isError: false
    };
  }
}
