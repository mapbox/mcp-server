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
import { ListDatasourcesTool } from '../../../src/tools/list-datasources-tool/ListDatasourcesTool.js';
import { nextStart } from '../../../src/tools/shared/apiResults.js';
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
        initial_version: null,
        branches: [{ name: 'main', version: '42' }]
      });
    }
    return respond({
      id: 'draft',
      display_name: null,
      initial_version: null,
      branches: []
    });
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

  it('keeps the page when a datasource cannot be read, listing it without details', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const ok = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(async (url: string) =>
      new URL(url).pathname.endsWith('/draft')
        ? respond({ message: 'Too Many Requests' }, { status: 429 })
        : ok(url)
    );
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(result.isError).toBe(false);
    expect(structuredOf<ListDatasourcesOutput>(result)).toEqual({
      datasources: [
        { id: 'trails', display_name: 'Colorado trails', empty: false },
        { id: 'draft' }
      ],
      next_start: 'abc123',
      details_error: expect.stringContaining('Too Many Requests')
    });
    expect(textOf(result)).toContain('- draft (details not read)');
    expect(textOf(result)).toContain(
      "Couldn't read the details of 1 datasource"
    );
  });

  it.each([
    ['a network error', 'throw'],
    ['a body that is not JSON', 'not-json']
  ])('keeps the page when a detail read hits %s', async (_, failure) => {
    const { httpRequest, mockHttpRequest } = setup();
    const ok = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(async (url: string) => {
      if (!new URL(url).pathname.endsWith('/draft')) return ok(url);
      if (failure === 'throw') throw new TypeError('fetch failed');
      return {
        ...respond({}),
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        }
      };
    });
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(result.isError).toBe(false);
    const output = structuredOf<ListDatasourcesOutput>(result);
    expect(output.datasources[1]).toEqual({ id: 'draft' });
    expect(output.details_error).toBeDefined();
  });

  it('stops reading details after one fails', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    const ids = Array.from({ length: 12 }, (_, i) => ({ id: `d${i}` }));
    mockHttpRequest.mockImplementation(async (url: string) =>
      new URL(url).pathname === '/db/v1/datasources/test-user'
        ? respond({ datasources: ids })
        : respond({ message: 'Too Many Requests' }, { status: 429 })
    );
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    // The list, then the first round of reads; none after the first failure.
    expect(mockHttpRequest.mock.calls.length).toBeLessThanOrEqual(6);
    expect(structuredOf<ListDatasourcesOutput>(result).datasources).toEqual(
      ids
    );
  });

  it('pages at most 25 datasources at a time', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      { limit: 26 },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });

  it('skips a datasource deleted while listing', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const ok = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(async (url: string) =>
      new URL(url).pathname.endsWith('/draft')
        ? respond({ message: 'Not Found' }, { status: 404 })
        : ok(url)
    );
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(result.isError).toBe(false);
    expect(structuredOf<ListDatasourcesOutput>(result)).toEqual({
      datasources: [
        { id: 'trails', display_name: 'Colorado trails', empty: false }
      ],
      next_start: 'abc123'
    });
    expect(textOf(result)).toContain(
      'Datasources (1):\n- trails "Colorado trails"\n\n'
    );
  });

  it('says when a page lists nothing but more follow', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const ok = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(async (url: string) =>
      new URL(url).pathname === '/db/v1/datasources/test-user'
        ? ok(url)
        : respond({ message: 'Not Found' }, { status: 404 })
    );
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(textOf(result)).toContain('No datasources on this page.');
    expect(textOf(result)).not.toContain('This account has no datasources');
  });

  it('reads at most 5 datasources at a time', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    let open = 0;
    let most = 0;
    mockHttpRequest.mockImplementation(async (url: string) => {
      if (new URL(url).pathname === '/db/v1/datasources/test-user') {
        return respond({
          datasources: Array.from({ length: 20 }, (_, i) => ({ id: `d${i}` }))
        });
      }
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open--;
      return respond({ display_name: null, branches: [] });
    });
    const result = await new ListDatasourcesTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(
      structuredOf<ListDatasourcesOutput>(result).datasources
    ).toHaveLength(20);
    expect(most).toBe(5);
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
