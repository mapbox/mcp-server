// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature';

import { describe, it, expect, afterEach, vi } from 'vitest';
import type { ServerContext } from '@modelcontextprotocol/server';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import {
  ListDatasourcesTool,
  nextStart
} from '../../../src/tools/list-datasources-tool/ListDatasourcesTool.js';
import type { ListDatasourcesOutput } from '../../../src/tools/list-datasources-tool/ListDatasourcesTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';

const token = `sk.${Buffer.from(JSON.stringify({ u: 'test-user' })).toString('base64')}.sig`;
const withToken = { http: { authInfo: { token } } } as unknown as ServerContext;

const NEXT_LINK = `<https://api.mapbox.com/db/v1/datasources/test-user?limit=2&access_token=${token}&start=abc123>; rel="next"`;

function respond(body: unknown, init: { status?: number; link?: string } = {}) {
  const status = init.status ?? 200;
  return {
    ok: status < 400,
    status,
    statusText: status < 400 ? 'OK' : 'Forbidden',
    headers: new Headers(init.link ? { link: init.link } : {}),
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

function setup() {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  mockHttpRequest.mockImplementation(async (url: string) => {
    const path = new URL(url).pathname;
    if (path === '/db/v1/datasources/test-user') {
      return respond(
        { datasources: [{ id: 'trails' }, { id: 'draft' }] },
        { link: NEXT_LINK }
      );
    }
    if (path.endsWith('/trails')) {
      return respond({
        id: 'trails',
        display_name: 'Colorado trails',
        initial_version: '1'
      });
    }
    return respond({ id: 'draft', display_name: null, initial_version: null });
  });
  return { httpRequest, mockHttpRequest };
}

describe('ListDatasourcesTool', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new ListDatasourcesTool({ httpRequest }).run({}, withToken);
    assertHeadersSent(mockHttpRequest, { expectedCalls: 3 });
  });

  it("lists the token's account a page at a time", async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new ListDatasourcesTool({ httpRequest }).run(
      { limit: 2, start: 'xyz' },
      withToken
    );
    const url = new URL(mockHttpRequest.mock.calls[0][0]);
    expect(url.pathname).toBe('/db/v1/datasources/test-user');
    expect(url.searchParams.get('limit')).toBe('2');
    expect(url.searchParams.get('start')).toBe('xyz');
  });

  it('names each datasource and passes on only the next cursor', async () => {
    const { httpRequest } = setup();
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );

    expect(result.isError).toBe(false);
    expect(structuredOf<ListDatasourcesOutput>(result)).toEqual({
      datasources: [
        { id: 'trails', display_name: 'Colorado trails', empty: false },
        { id: 'draft', display_name: null, empty: true }
      ],
      next_start: 'abc123'
    });
    expect(textOf(result)).toContain('- trails "Colorado trails"');
    expect(textOf(result)).not.toContain(token);
  });

  it('names the scope a refused token lacks', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockResolvedValue(
      respond(
        { message: 'This API requires a token with datasources:list scope.' },
        { status: 403 }
      )
    );
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('datasources:list scope');
  });

  it('reads the cursor from a Link header', () => {
    expect(nextStart(NEXT_LINK)).toBe('abc123');
    expect(nextStart(null)).toBeUndefined();
  });
});
