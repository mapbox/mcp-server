// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
  nextStart
} from '../shared/apiResults.js';
import {
  LIST_SCOPE,
  describeTileset,
  tilesetsErrorMessage,
  tilesetsUrl,
  toTilesetSummary,
  type ApiTileset
} from '../shared/tilesets.js';
import {
  ListTilesetsInputSchema,
  type ListTilesetsInput
} from './ListTilesetsTool.input.schema.js';
import {
  ListTilesetsOutputSchema,
  type ListTilesetsOutput
} from './ListTilesetsTool.output.schema.js';

export class ListTilesetsTool extends MapboxApiBasedTool<
  typeof ListTilesetsInputSchema,
  typeof ListTilesetsOutputSchema
> {
  name = 'list_tilesets_tool';
  description =
    "Lists the tilesets in the user's Mapbox account, most recently changed first: vector tiles that " +
    "maps and styles draw, built from the user's datasources. Returns each tileset's ID, name, the version " +
    'maps show, and whether it has changes not yet published, a page at a time.';
  annotations = {
    title: 'List Tilesets',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: ListTilesetsInputSchema,
      outputSchema: ListTilesetsOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: ListTilesetsInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const account = getUserNameFromToken(accessToken);
    if (!account) return errorResult(NO_ACCOUNT);
    const url = tilesetsUrl(accessToken, account);
    url.searchParams.set('limit', String(input.limit));
    if (input.start) url.searchParams.set('start', input.start);

    const response = await this.httpRequest(url.toString());
    if (!response.ok) {
      return failure(
        'Listing tilesets',
        response,
        await tilesetsErrorMessage(response),
        LIST_SCOPE
      );
    }
    const output: ListTilesetsOutput = {
      tilesets: ((await response.json()) as ApiTileset[]).map(toTilesetSummary),
      next_start: nextStart(response.headers.get('link'))
    };
    const text = [
      output.tilesets.length > 0
        ? output.tilesets.map((t) => `- ${describeTileset(t)}`).join('\n')
        : output.next_start
          ? 'No tilesets on this page.'
          : 'This account has no tilesets.',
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
