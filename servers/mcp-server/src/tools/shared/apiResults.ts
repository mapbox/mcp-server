// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';

export function errorText(result: CallToolResult): string {
  const block = result.content[0];
  return block?.type === 'text' ? block.text : '';
}

/** A message ready to sit inside a sentence. */
export function trimPeriod(text: string): string {
  return text.replace(/\.$/, '');
}

export function okResult(
  text: string,
  structuredContent: Record<string, unknown>
): CallToolResult {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
    isError: false
  };
}

export function reasonOf(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'it took too long';
  }
  return error instanceof Error ? error.message : String(error);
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
      ? ` This needs an access token with the ${scope} ${scope.includes(' and ') ? 'scopes' : 'scope'}.`
      : retryHint(response);
  return errorResult(`${action} failed: ${trimPeriod(message)}.${hint}`);
}

// Only the list tools need a cursor. Jobs just need to know if another page exists.
export const NEXT_LINK =
  /<([^>]+)>\s*;\s*rel\s*=\s*(?:"next"|next)\s*(?:[,;]|$)/i;

/**
 * The `start` cursor of a `Link: <...>; rel="next"` header. The link also
 * carries the access token, so only the cursor is passed on.
 */
export function nextStart(link: string | null): string | undefined {
  const next = link?.match(NEXT_LINK);
  if (!next) return undefined;
  return URL.parse(next[1])?.searchParams.get('start') ?? undefined;
}
