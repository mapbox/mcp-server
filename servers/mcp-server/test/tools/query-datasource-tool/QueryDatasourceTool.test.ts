// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature';

import { describe, it, expect, afterEach, vi } from 'vitest';
import z from 'zod';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import {
  MAX_RAW_BYTES,
  MAX_SUMMARY_BYTES,
  QueryDatasourceTool
} from '../../../src/tools/query-datasource-tool/QueryDatasourceTool.js';
import { QueryDatasourceInputSchema } from '../../../src/tools/query-datasource-tool/QueryDatasourceTool.input.schema.js';
import {
  QueryDatasourceOutputSchema,
  type QueryDatasourceOutput
} from '../../../src/tools/query-datasource-tool/QueryDatasourceTool.output.schema.js';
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

function setup(body: unknown = PAGE, init: ResponseInit = {}) {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  mockHttpRequest.mockImplementation(
    async () => new Response(JSON.stringify(body), init)
  );
  return { httpRequest, mockHttpRequest };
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
    // A query only reads, so a failed one can be sent again.
    expect(init.retrySafe).toBe(true);
    expect(JSON.parse(init.body)).toEqual({
      datasource: { id: 'trails' },
      spatial: QUERY.spatial,
      filter: QUERY.filter,
      result: QUERY.result
    });
  });

  it('returns the feature collection with raw', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new QueryDatasourceTool({ httpRequest }).run({
      ...QUERY,
      raw: true
    });
    expect(result.isError).toBe(false);
    expect(structuredOf(result)).toEqual(PAGE);
    expect(
      JSON.parse(mockHttpRequest.mock.calls[0][1].body)
    ).not.toHaveProperty('raw');
  });

  it('summarizes the matches by default', async () => {
    const features = Array.from({ length: 60 }, (_, i) => ({
      type: 'Feature',
      id: `t${i}`,
      geometry: {
        type: 'LineString',
        coordinates: [
          [-105.123456789, 40.0],
          [-105.0, 40.2]
        ]
      },
      properties: {
        name: `Trail ${i}`,
        difficulty: i % 3 === 0 ? 'hard' : 'easy',
        length_km: i,
        notes: 'n'.repeat(500)
      }
    }));
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features,
      _mbx: { complete: false, continue: 'next-page', version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    const text = textOf(result);

    expect(result.isError).toBe(false);
    expect(text).toContain('60 features returned');
    expect(text).toContain('continue "next-page"');
    expect(text).toContain('length_km: min 0, max 59, mean 29.5');
    expect(text).toContain('difficulty: "easy" (40), "hard" (20)');
    expect(text).not.toContain('name: "Trail');
    expect(text).toContain(
      '{"id":"t0","lnglat":[-105.06173,40.1],"properties":{"name":"Trail 0"'
    );
    expect(text).not.toContain('-105.123456789');
    expect(text).not.toContain('n'.repeat(201));
    expect(text).toContain(
      'Only if you need exact geometries, every returned feature or full property values'
    );
    expect(text).toContain('raw: true and no continue');
    expect(text).toContain('with the same raw value');

    const output = structuredOf<QueryDatasourceOutput>(result);
    expect(output.returned).toBe(60);
    expect(output.sample).toHaveLength(50);
    expect(output).not.toHaveProperty('features');
    expect(output._mbx.continue).toBe('next-page');
    expect(QueryDatasourceOutputSchema.safeParse(output).success).toBe(true);
  });

  it("keeps each within_distance match's distance in the sample", async () => {
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'a',
          geometry: { type: 'Point', coordinates: [-105.27, 40.01] },
          properties: {},
          _mbx: { distance: 0.4, distance_unit: 'km' }
        }
      ],
      _mbx: { complete: false, version: '42', distance_cutoff: 0.4 }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(textOf(result)).toContain('"distance":0.4');
    expect(textOf(result)).toContain(
      'complete only up to a distance of 0.4 km'
    );
  });

  it('asks for bounding-box centers unless the query wants no geometry or raw', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const tool = new QueryDatasourceTool({ httpRequest });
    const sent = () =>
      JSON.parse(mockHttpRequest.mock.lastCall![1].body).result?.geometry;
    await tool.run({ ...QUERY, result: { geometry: 'full' } });
    expect(sent()).toBe('bbox_center');
    await tool.run({ ...QUERY, result: undefined });
    expect(sent()).toBe('bbox_center');
    await tool.run({ ...QUERY, result: { geometry: 'none' } });
    expect(sent()).toBe('none');
    await tool.run({ ...QUERY, result: { geometry: 'full' }, raw: true });
    expect(sent()).toBe('full');
  });

  it('keeps paging past an empty page', async () => {
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features: [],
      _mbx: { complete: false, continue: 'next-page', version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(textOf(result)).not.toContain('No features matched');
    expect(textOf(result)).toContain('0 features returned');
    expect(textOf(result)).toContain('continue "next-page"');
  });

  it('keeps properties apart from the row id and location', async () => {
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'uuid-1',
          geometry: { type: 'Point', coordinates: [-105.27, 40.01] },
          properties: { id: 7, lnglat: 'here' }
        }
      ],
      _mbx: { complete: true, version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(structuredOf<QueryDatasourceOutput>(result).sample![0]).toEqual({
      id: 'uuid-1',
      lnglat: [-105.27, 40.01],
      properties: { id: 7, lnglat: 'here' }
    });
  });

  it('keeps a mean between the smallest and largest values', async () => {
    const features = [0.0001, 0.0004, 1e13, 1e13 + 2].map((v, i) => ({
      type: 'Feature',
      id: `f${i}`,
      geometry: null,
      properties: { [i < 2 ? 'small' : 'big']: v }
    }));
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features,
      _mbx: { complete: true, version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    const { numeric_stats } = structuredOf<QueryDatasourceOutput>(result);
    expect(numeric_stats!.small.mean).toBe(0.00025);
    expect(numeric_stats!.big.mean).toBe(1e13);
  });

  it('counts no values for a column unique apart from its objects', async () => {
    const features = ['a', 'b', { x: 1 }, { x: 1 }].map((v, i) => ({
      type: 'Feature',
      id: `f${i}`,
      geometry: null,
      properties: { mixed: v }
    }));
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features,
      _mbx: { complete: true, version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(
      structuredOf<QueryDatasourceOutput>(result).value_counts
    ).not.toHaveProperty('mixed');
  });

  it('says when features are too wide to sample', async () => {
    const properties = Object.fromEntries(
      Array.from({ length: 2000 }, (_, i) => [`p${i}`, i])
    );
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: 'a', geometry: null, properties }],
      _mbx: { complete: true, version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(textOf(result)).toContain('narrow it with result.select');
  });

  it('mentions locations only when the rows have them', async () => {
    const { httpRequest } = setup();
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(textOf(result)).toContain('Sample (1 of 1):');
    expect(textOf(result)).not.toContain('lnglat');
    expect(
      structuredOf<QueryDatasourceOutput>(result).sample![0]
    ).not.toHaveProperty('lnglat');
  });

  it('offers raw only when the summary leaves something out', async () => {
    const { httpRequest } = setup({
      ...PAGE,
      _mbx: { complete: true, version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(textOf(result)).not.toContain('raw: true');
  });

  it('says when nothing matched', async () => {
    const { httpRequest } = setup({
      type: 'FeatureCollection',
      features: [],
      _mbx: { complete: true, version: '42' }
    });
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(textOf(result)).toContain('No features matched.');
  });

  it('refuses a page too large to summarize', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockResolvedValue(
      new Response(new ReadableStream({ cancel: vi.fn() }), {
        headers: { 'content-length': String(MAX_SUMMARY_BYTES + 1) }
      })
    );
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('result.geometry "none"');
    expect(textOf(result)).not.toContain('bbox_center');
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
    const { httpRequest } = setup(problem, { status: 400 });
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
          properties: { blob: 'x'.repeat(MAX_RAW_BYTES) }
        }
      ]
    };
    const { httpRequest } = setup(big);
    const result = await new QueryDatasourceTool({ httpRequest }).run({
      ...QUERY,
      raw: true
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('result.geometry "none"');
  });

  it('refuses a response declared too large without reading it', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    const cancel = vi.fn();
    mockHttpRequest.mockResolvedValue(
      new Response(new ReadableStream({ cancel }), {
        headers: { 'content-length': String(MAX_RAW_BYTES + 1) }
      })
    );
    const result = await new QueryDatasourceTool({ httpRequest }).run({
      ...QUERY,
      raw: true
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('result.geometry "none"');
    expect(cancel).toHaveBeenCalled();
  });

  it('takes only numeric version IDs', () => {
    expect(
      QueryDatasourceInputSchema.safeParse({ ...QUERY, version: 'main' })
        .success
    ).toBe(false);
    expect(
      QueryDatasourceInputSchema.safeParse({ ...QUERY, version: '42' }).success
    ).toBe(true);
  });

  it('states the API distance limits', () => {
    const text = JSON.stringify(z.toJSONSchema(QueryDatasourceInputSchema));
    expect(text).toContain('250 km');
    expect(text).toContain('500 km');
  });

  it('publishes an output schema that allows within_distance results', () => {
    const feature = {
      type: 'Feature',
      id: 'a',
      geometry: null,
      properties: {},
      _mbx: { distance: 0.4, distance_unit: 'km' }
    };
    const items = (
      z.toJSONSchema(QueryDatasourceOutputSchema, {
        io: 'output'
      }) as unknown as {
        properties: {
          features: { items: { properties: Record<string, unknown> } };
        };
      }
    ).properties.features.items;
    expect(Object.keys(items.properties)).toEqual(
      expect.arrayContaining(Object.keys(feature))
    );
    expect(
      QueryDatasourceOutputSchema.parse({
        type: 'FeatureCollection',
        features: [feature],
        _mbx: { complete: true, version: '42', distance_cutoff: 0.4 }
      }).features![0]._mbx
    ).toEqual(feature._mbx);
  });

  it('says when a successful response is not JSON', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockImplementation(
      async () => new Response('<html>Bad gateway</html>', { status: 200 })
    );
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "The Spatial Query API's response couldn't be read. Try the query again."
    );
  });

  it('says when a rate-limited query can be retried', async () => {
    const reset = Math.ceil(Date.now() / 1000) + 30;
    const { httpRequest } = setup(
      { title: 'Too Many Requests', status: 429 },
      { status: 429, headers: { 'x-rate-limit-reset': String(reset) } }
    );
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/Rate limited: try again in (29|30|31) s\./);
  });

  it('cuts a long error body short', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockResolvedValue(
      new Response('<html>' + 'x'.repeat(100_000), { status: 502 })
    );
    const result = await new QueryDatasourceTool({ httpRequest }).run(QUERY);
    expect(result.isError).toBe(true);
    expect(textOf(result).length).toBeLessThan(20_000);
  });

  it('takes only datasource IDs the API accepts', () => {
    for (const datasource of [
      '.',
      '..',
      'owner.trails',
      'a/b',
      'x'.repeat(65)
    ]) {
      expect(
        QueryDatasourceInputSchema.safeParse({ ...QUERY, datasource }).success
      ).toBe(false);
    }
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
