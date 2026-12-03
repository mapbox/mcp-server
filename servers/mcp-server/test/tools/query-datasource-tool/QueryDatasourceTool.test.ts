// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature';

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import {
  MAX_RESPONSE_CHARS,
  QueryDatasourceTool
} from '../../../src/tools/query-datasource-tool/QueryDatasourceTool.js';
import { QueryDatasourceInputSchema } from '../../../src/tools/query-datasource-tool/QueryDatasourceTool.input.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';

const PAGE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'a',
      geometry: null,
      properties: { name: 'Mesa Trail' }
    }
  ],
  _mbx: { complete: false, continue: 'next-page', version: '42' }
};

const QUERY = {
  datasource: 'trails',
  spatial: { bbox: [-105.3, 39.9, -105.2, 40.1] },
  filter: ['==', ['get', 'difficulty'], 'easy'],
  result: { select: ['name'], geometry: 'none' }
};

function setup(body: unknown = PAGE, overrides: Partial<Response> = {}) {
  return setupHttpRequest({
    text: async () => JSON.stringify(body),
    ...overrides
  });
}

describe('QueryDatasourceTool', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    assertHeadersSent(mockHttpRequest);
  });

  it('posts the query document, with continue as a parameter', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new QueryDatasourceTool({ httpRequest }).run({
      ...QUERY,
      continue: 'next-page'
    });

    const [url, init] = mockHttpRequest.mock.calls[0];
    expect(new URL(url).pathname).toBe('/db/v1/spatialquery');
    expect(new URL(url).searchParams.get('continue')).toBe('next-page');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      datasource: { id: 'trails' },
      spatial: QUERY.spatial,
      filter: QUERY.filter,
      result: QUERY.result
    });
  });

  it('returns the feature collection', async () => {
    const { httpRequest } = setup();
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(false);
    expect(structuredOf(result)).toEqual(PAGE);
  });

  it('passes the problem details of a refused query through', async () => {
    const problem = {
      title: 'Bad Request',
      status: 400,
      errors: [
        {
          code: 'unknown_filter_field',
          at: 'filter[1][1]',
          valid: ['difficulty', 'name']
        }
      ]
    };
    const { httpRequest } = setup(problem, { ok: false, status: 400 });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"valid":["difficulty","name"]');
  });

  it('asks for a smaller response instead of returning one too large to use', async () => {
    const big = {
      ...PAGE,
      features: [
        {
          ...PAGE.features[0],
          properties: { blob: 'x'.repeat(MAX_RESPONSE_CHARS) }
        }
      ]
    };
    const { httpRequest } = setup(big);
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('result.geometry "none"');
  });

  it('takes exactly one spatial operator', () => {
    const point = {
      geometry: { type: 'Point', coordinates: [-105.27, 40.01] }
    };
    expect(
      QueryDatasourceInputSchema.safeParse({ ...QUERY, spatial: {} }).success
    ).toBe(false);
    expect(
      QueryDatasourceInputSchema.safeParse({
        ...QUERY,
        spatial: { bbox: QUERY.spatial.bbox, intersects: point }
      }).success
    ).toBe(false);
    expect(
      QueryDatasourceInputSchema.safeParse({
        ...QUERY,
        spatial: { intersects: point }
      }).success
    ).toBe(true);
  });
});
