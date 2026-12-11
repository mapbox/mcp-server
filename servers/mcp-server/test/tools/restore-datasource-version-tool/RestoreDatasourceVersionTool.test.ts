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
import { RestoreDatasourceVersionTool } from '../../../src/tools/restore-datasource-version-tool/RestoreDatasourceVersionTool.js';
import type { RestoreDatasourceVersionOutput } from '../../../src/tools/restore-datasource-version-tool/RestoreDatasourceVersionTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';

const token = `sk.${Buffer.from(JSON.stringify({ u: 'test-user' })).toString('base64')}.sig`;
const withToken = { http: { authInfo: { token } } } as unknown as ServerContext;

const BASE = '/db/v1/datasources/test-user/trails';

type Reply = { status: number; body?: unknown };

function setup(routes: Record<string, Reply> = {}) {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  const defaults: Record<string, Reply> = {
    [`GET ${BASE}`]: {
      status: 200,
      body: {
        owner: 'test-user',
        id: 'trails',
        initial_version: '100',
        branches: [
          { name: 'main', version: '300' },
          { name: 'draft', version: '250' }
        ]
      }
    },
    [`PUT ${BASE}/branches/main`]: {
      status: 200,
      body: { owner: 'test-user', id: 'trails', branch: 'main' }
    }
  };
  mockHttpRequest.mockImplementation(
    async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
      const { status, body } = routes[key] ??
        defaults[key] ?? { status: 404, body: { message: 'Not Found' } };
      return {
        ok: status < 300,
        status,
        statusText: status < 300 ? 'OK' : 'Error',
        headers: new Headers(),
        json: async () => body,
        text: async () => JSON.stringify(body ?? {})
      };
    }
  );
  return { httpRequest, mockHttpRequest };
}

function calls(mock: ReturnType<typeof setup>['mockHttpRequest']) {
  return mock.mock.calls.map(
    ([url, init]) => `${init?.method ?? 'GET'} ${new URL(url).pathname}`
  );
}

describe('RestoreDatasourceVersionTool', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '200' },
      withToken
    );
    assertHeadersSent(mockHttpRequest, { callIndex: 0, expectedCalls: 2 });
  });

  it('points main at the version it is given and names the one it replaced', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '200' },
      withToken
    );
    expect(calls(mockHttpRequest)).toEqual([
      `GET ${BASE}`,
      `PUT ${BASE}/branches/main`
    ]);
    const [, init] = mockHttpRequest.mock.calls[1];
    expect(JSON.parse(init.body as string)).toEqual({ version: '200' });
    expect(result.isError).toBeFalsy();
    expect(structuredOf<RestoreDatasourceVersionOutput>(result)).toEqual({
      datasource: 'trails',
      version: '200',
      replaced_version: '300'
    });
    expect(textOf(result)).toBe(
      '`trails` now serves version 200 instead of 300. To reverse this, restore version 300.'
    );
  });

  it('does nothing when the datasource already serves that version', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '300' },
      withToken
    );
    expect(calls(mockHttpRequest)).toEqual([`GET ${BASE}`]);
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toBe('`trails` already serves version 300.');
    expect(structuredOf<RestoreDatasourceVersionOutput>(result)).toEqual({
      datasource: 'trails',
      version: '300',
      replaced_version: '300'
    });
  });

  it('says an empty datasource has nothing to restore', async () => {
    const { httpRequest } = setup({
      [`GET ${BASE}`]: {
        status: 200,
        body: { initial_version: null, branches: [] }
      }
    });
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '200' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('holds no data');
  });

  it('says when the datasource does not exist', async () => {
    const { httpRequest } = setup({
      [`GET ${BASE}`]: { status: 404, body: { message: 'Not Found' } }
    });
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '200' },
      withToken
    );
    expect(textOf(result)).toBe('No datasource `trails`.');
  });

  it('says when the version does not exist', async () => {
    const { httpRequest } = setup({
      [`PUT ${BASE}/branches/main`]: {
        status: 404,
        body: { message: 'Version not found' }
      }
    });
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '150' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      '`trails` has no version 150. `trails` still serves version 300.'
    );
  });

  it('reports a failed restore', async () => {
    const { httpRequest } = setup({
      [`PUT ${BASE}/branches/main`]: {
        status: 500,
        body: { message: 'Internal Server Error' }
      }
    });
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '150' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'Restoring version 150 of `trails` failed'
    );
  });

  it('names the scope a restore needs when the token is refused', async () => {
    const { httpRequest } = setup({
      [`PUT ${BASE}/branches/main`]: {
        status: 403,
        body: { message: 'Forbidden' }
      }
    });
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', version: '150' },
      withToken
    );
    expect(textOf(result)).toContain('datasources:write scope');
  });

  it.each([
    ['is missing', {}],
    ['is not a version id', { version: 'main' }]
  ])('rejects a call whose version %s', async (_, extra) => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new RestoreDatasourceVersionTool({ httpRequest }).run(
      { datasource: 'trails', ...extra },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });
});
