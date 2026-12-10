// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { ServerContext } from '@modelcontextprotocol/server';
import { setupHttpRequest } from '../../utils/httpPipelineUtils.js';

export const token = `sk.${Buffer.from(JSON.stringify({ u: 'penny' })).toString('base64')}.sig`;
export const withToken = {
  http: { authInfo: { token } }
} as unknown as ServerContext;

export const TILESET = '/tilesets/v2/penny.trees';

export type Reply = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

/** A mocked API answering `METHOD /path` routes; a list of replies is served in order, the last one repeating. */
export function routes(table: Record<string, Reply | Reply[]>) {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  const served: Record<string, number> = {};
  mockHttpRequest.mockImplementation(
    async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
      const entry = table[key] ?? {
        status: 404,
        body: { message: 'Not Found' }
      };
      const replies = Array.isArray(entry) ? entry : [entry];
      const n = (served[key] = (served[key] ?? -1) + 1);
      const { status, body, headers } =
        replies[Math.min(n, replies.length - 1)];
      return {
        ok: status < 300,
        status,
        statusText: status < 300 ? 'OK' : 'Error',
        headers: new Headers(headers),
        json: async () => body,
        text: async () => JSON.stringify(body ?? {})
      };
    }
  );
  const calls = () =>
    mockHttpRequest.mock.calls.map(
      ([url, init]) => `${init?.method ?? 'GET'} ${new URL(url).pathname}`
    );
  return { httpRequest, mockHttpRequest, calls };
}

export const apiTileset = (tags = {}) => ({
  tilesetId: 'penny.trees',
  owner: 'penny',
  name: 'Trees',
  type: 'vector',
  visibility: 'private',
  created: '2026-12-01T00:00:00.000Z',
  modified: '2026-12-02T00:00:00.000Z',
  tags
});

export const apiJob = (stage: string, extra = {}) => ({
  id: 'job1',
  stage,
  tilesetId: 'penny.trees',
  version: 'v2',
  errors: [],
  warnings: [],
  created: 1,
  completed: stage === 'success' ? 2 : null,
  ...extra
});
