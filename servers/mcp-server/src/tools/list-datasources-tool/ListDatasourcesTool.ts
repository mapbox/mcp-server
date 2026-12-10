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
  ListDatasourcesInputSchema,
  type ListDatasourcesInput
} from './ListDatasourcesTool.input.schema.js';
import {
  ListDatasourcesOutputSchema,
  type DatasourceSummary,
  type ListDatasourcesOutput
} from './ListDatasourcesTool.output.schema.js';

interface DatasourceDetail {
  display_name: string | null;
  branches: { name: string }[];
}

// Each datasource's name takes its own request; a page can hold 25.
const CONCURRENCY = 5;

/**
 * The `start` cursor of a `Link: <...>; rel="next"` header. The link also
 * carries the access token, so only the cursor is passed on.
 */
export function nextStart(link: string | null): string | undefined {
  const next = link?.match(/<([^>]+)>\s*;\s*rel="next"/);
  return next
    ? (new URL(next[1]).searchParams.get('start') ?? undefined)
    : undefined;
}

export class ListDatasourcesTool extends MapboxApiBasedTool<
  typeof ListDatasourcesInputSchema,
  typeof ListDatasourcesOutputSchema
> {
  name = 'list_datasources_tool';
  description =
    "Lists the datasources in the user's Mapbox account: sets of features (points, lines, polygons " +
    'with properties) the user uploaded, for example through Data Workbench. Use it to find the ' +
    "datasource a question is about when you don't know its ID; match the user's words against " +
    'display_name. Then call get_datasource_tool for its properties, and query_datasource_tool to ' +
    'query it. Returns each ID, display name, and whether it is empty, a page at a time.';
  annotations = {
    title: 'List Datasources',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: ListDatasourcesInputSchema,
      outputSchema: ListDatasourcesOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: ListDatasourcesInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const url = datasourcesUrl(accessToken);
    if (!url) return errorResult(NO_ACCOUNT);
    url.searchParams.set('limit', String(input.limit));
    if (input.start) url.searchParams.set('start', input.start);

    const response = await this.httpRequest(url.toString());
    if (!response.ok) {
      return failure(
        'Listing datasources',
        response,
        await this.getErrorMessage(response),
        'datasources:list'
      );
    }
    const { datasources } = (await response.json()) as {
      datasources: { id: string }[];
    };

    // A datasource whose details aren't read is still listed, by ID alone.
    const summaries: (DatasourceSummary | null)[] = datasources.map(
      ({ id }) => ({ id })
    );
    let failed: CallToolResult | undefined;
    let next = 0;
    const worker = async () => {
      while (!failed && next < datasources.length) {
        const i = next++;
        const { id } = datasources[i];
        try {
          const detail = await this.httpRequest(
            datasourcesUrl(
              accessToken,
              `/${encodeURIComponent(id)}`
            )!.toString()
          );
          // Deleted since the list was read.
          if (detail.status === 404) {
            summaries[i] = null;
            continue;
          }
          // Stop reading at the first failure: a rate limit would refuse the rest too.
          if (!detail.ok) {
            failed = failure(
              'Reading datasource details',
              detail,
              await this.getErrorMessage(detail),
              'datasources:read'
            );
            return;
          }
          const { display_name, branches } =
            (await detail.json()) as DatasourceDetail;
          summaries[i] = {
            id,
            display_name,
            empty: !branches.some((b) => b.name === 'main')
          };
        } catch (error) {
          failed = errorResult(
            `Reading datasource details failed (${error instanceof Error ? error.message : String(error)}).`
          );
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const output: ListDatasourcesOutput = {
      datasources: summaries.filter((s): s is DatasourceSummary => s !== null),
      next_start: nextStart(response.headers.get('link'))
    };
    const detailsError = failed
      ? (failed.content[0] as { text: string }).text
      : undefined;

    const listed = output.datasources;
    const unread = listed.filter((d) => d.empty === undefined).length;
    if (detailsError && unread > 0) output.details_error = detailsError;
    const lines = listed.map(
      (d) =>
        `- ${d.id}${d.display_name ? ` "${d.display_name}"` : ''}` +
        (d.empty === undefined
          ? ' (details not read)'
          : d.empty
            ? ' (empty)'
            : '')
    );
    const text = [
      listed.length > 0
        ? `Datasources (${listed.length}):\n${lines.join('\n')}`
        : output.next_start
          ? 'No datasources on this page.'
          : 'This account has no datasources.',
      failed && unread > 0
        ? `Couldn't read the details of ${unread} datasource${unread === 1 ? '' : 's'}: ${detailsError}`
        : undefined,
      output.next_start
        ? `More follow: call again with start "${output.next_start}".`
        : undefined
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      content: [{ type: 'text', text }],
      structuredContent: output,
      isError: false
    };
  }
}
