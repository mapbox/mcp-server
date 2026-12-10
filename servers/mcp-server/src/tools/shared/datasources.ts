// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';

/**
 * A Datasources API URL under the token's account, e.g.
 * `db/v1/datasources/{account}/{id}`. The account comes from the token's
 * unverified `u` claim, which only builds the path: the API itself checks
 * that the token may read it.
 */
export function datasourcesUrl(
  accessToken: string,
  path: string = ''
): URL | undefined {
  const account = getUserNameFromToken(accessToken);
  if (!account) return undefined;
  const url = new URL(
    `db/v1/datasources/${account}${path}`,
    MapboxApiBasedTool.mapboxApiEndpoint
  );
  url.searchParams.set('access_token', accessToken);
  return url;
}

/** Whether a datasource's detail shows any data: a datasource has no main branch until its first upload. */
export function hasData(detail: { branches?: { name: string }[] }): boolean {
  return detail.branches?.some((b) => b.name === 'main') ?? false;
}

/** The datasource IDs the Datasources API accepts. */
export const DATASOURCE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

export function errorText(result: CallToolResult): string {
  const block = result.content[0];
  return block?.type === 'text' ? block.text : '';
}

/** A message ready to sit inside a sentence. */
export function trimPeriod(text: string): string {
  return text.replace(/\.$/, '');
}

export function errorResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

export const NO_ACCOUNT =
  "Couldn't read the account name from the access token.";

/** For a rate-limited response, when the limit's window ends. */
export function retryHint(response: Response): string {
  const reset = Number(response.headers.get('x-rate-limit-reset'));
  if (response.status !== 429 || !reset) return '';
  const seconds = Math.max(1, Math.ceil(reset - Date.now() / 1000));
  return ` Rate limited: try again in ${seconds} s.`;
}

export function failure(
  action: string,
  response: Response,
  message: string,
  scope: string
): CallToolResult {
  const hint =
    response.status === 401 || response.status === 403
      ? ` This needs an access token with the ${scope} scope.`
      : retryHint(response);
  return errorResult(`${action} failed: ${trimPeriod(message)}.${hint}`);
}
