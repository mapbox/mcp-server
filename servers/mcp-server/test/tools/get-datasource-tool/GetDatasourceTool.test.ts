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
import { GetDatasourceTool } from '../../../src/tools/get-datasource-tool/GetDatasourceTool.js';
import type { GetDatasourceOutput } from '../../../src/tools/get-datasource-tool/GetDatasourceTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';

const token = `sk.${Buffer.from(JSON.stringify({ u: 'test-user' })).toString('base64')}.sig`;
const withToken = { http: { authInfo: { token } } } as unknown as ServerContext;

const VERSION = {
  id: 'trails',
  display_name: 'Colorado trails',
  version: '42',
  parent_version: null,
  memo: 'ignored',
  feature_count: 3,
  total_size: 900,
  bbox: [-105.3, 39.9, -105.2, 40.1],
  geometry_types: { LineString: 3 },
  fields: [
    {
      name: 'difficulty',
      type: 'string',
      null_count: 0,
      values: Array.from({ length: 12 }, (_, i) => ({
        value: `level${i}`,
        count: 12 - i
      })),
      values_truncated: false,
      typical_length: 6
    },
    { name: 'length_km', type: 'double', null_count: 1, min: 0.5, max: 12 },
    {
      name: 'trail_id',
      type: 'string',
      null_count: 0,
      values: [
        { value: 't1', count: 1 },
        { value: 't2', count: 1 }
      ]
    }
  ]
};

const DETAIL = {
  owner: 'test-user',
  id: 'trails',
  display_name: 'Colorado trails',
  initial_version: '1',
  branches: [{ name: 'main', version: '42' }]
};

function setup(detail: unknown = DETAIL) {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  mockHttpRequest.mockImplementation(async (url: string) => {
    const body = new URL(url).pathname.includes('/versions/')
      ? VERSION
      : detail;
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      json: async () => body,
      text: async () => JSON.stringify(body)
    };
  });
  return { httpRequest, mockHttpRequest };
}

describe('GetDatasourceTool', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new GetDatasourceTool({ httpRequest }).run(
      { datasource: 'trails' },
      withToken
    );
    assertHeadersSent(mockHttpRequest, { expectedCalls: 2 });
  });

  it('describes the main branch version unless given one', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const tool = new GetDatasourceTool({ httpRequest });
    await tool.run({ datasource: 'trails' }, withToken);
    await tool.run({ datasource: 'trails', version: '7' }, withToken);
    const paths = mockHttpRequest.mock.calls.map(
      ([url]) => new URL(url).pathname
    );
    expect(paths).toEqual([
      '/db/v1/datasources/test-user/trails',
      '/db/v1/datasources/test-user/trails/versions/42',
      '/db/v1/datasources/test-user/trails/versions/7'
    ]);
  });

  it('says when a datasource has no data yet', async () => {
    const { httpRequest } = setup({ ...DETAIL, branches: [] });
    const result = await new GetDatasourceTool({ httpRequest }).run(
      { datasource: 'trails' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('has no data yet');
  });

  it('returns each property with its type, range and most common values', async () => {
    const { httpRequest } = setup();
    const result = await new GetDatasourceTool({ httpRequest }).run(
      { datasource: 'trails' },
      withToken
    );

    const output = structuredOf<GetDatasourceOutput>(result);
    expect(output.fields.map((f) => f.name)).toEqual([
      'difficulty',
      'length_km',
      'trail_id'
    ]);
    expect(output.fields[0].values).toHaveLength(10);
    expect(output.fields[2].values).toBeUndefined();
    expect(output).not.toHaveProperty('memo');
    expect(textOf(result)).toContain('3 features (3 LineString)');
    expect(textOf(result)).toContain(
      '- length_km: double, 1 without a value, 0.5 to 12'
    );
    expect(textOf(result)).toContain('most common: "level0" (12)');
  });

  it('names the scope a refused token lacks', async () => {
    const { httpRequest } = setupHttpRequest({
      json: async () => ({
        message: 'This API requires a token with datasources:read scope.'
      }),
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      text: async () =>
        '{"message":"This API requires a token with datasources:read scope."}'
    });
    const result = await new GetDatasourceTool({ httpRequest }).run(
      { datasource: 'trails' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('datasources:read scope');
  });
});
