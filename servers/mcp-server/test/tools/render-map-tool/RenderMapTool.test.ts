// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature';

import { describe, it, expect, afterEach, vi } from 'vitest';
import { RenderMapTool } from '../../../src/tools/render-map-tool/RenderMapTool.js';
import { tokenFor, ownerKeyFor } from '../../utils/tokenTestUtils.js';

describe('RenderMapTool', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('declares meta.ui.resourceUri targeting the shared map-app resource', () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    expect(tool.meta?.ui?.resourceUri).toBe('ui://mapbox/map-app/index.html');
  });

  it('declares the same CSP as the map-app resource, including a custom API endpoint', () => {
    const tool = new RenderMapTool({
      httpRequest: vi.fn(),
      apiEndpoint: () => 'https://api-staging.example.com/'
    });
    expect(tool.meta?.ui?.csp).toEqual({
      connectDomains: [
        'https://api.mapbox.com',
        'https://events.mapbox.com',
        'https://api-staging.example.com'
      ],
      resourceDomains: ['https://api.mapbox.com', 'blob:'],
      workerDomains: ['blob:']
    });
  });

  it('echoes layer + marker counts in the result', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const token = tokenFor('account-test-render-map');
    const result = await tool.run(
      {
        summary: 'Test trip',
        layers: [
          {
            id: 'route',
            type: 'line',
            data: {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-77, 38],
                  [-76, 39]
                ]
              },
              properties: {}
            },
            paint: { 'line-color': '#3b82f6', 'line-width': 5 }
          }
        ],
        markers: [
          { coordinates: [-77, 38], style: 'start' },
          { coordinates: [-76, 39], style: 'end' }
        ]
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token } } } as any
    );

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      rendered: boolean;
      layer_count: number;
      marker_count: number;
      mapboxRender?: { ref?: string };
    };
    expect(sc.rendered).toBe(true);
    expect(sc.layer_count).toBe(1);
    expect(sc.marker_count).toBe(2);
    // Small merged payloads get a self-describing mapbox://inline/ ref
    // rather than the ephemeral store — nothing server-side to lose on a
    // restart, which matters for Claude Desktop specifically (it strips
    // structuredContent and depends on resources/read against this exact
    // ref). See inlinePayloadRef.ts.
    expect(sc.mapboxRender?.ref).toMatch(/^mapbox:\/\/inline\/payload\?data=/);
    const { resolveInlinePayloadRef } =
      await import('../../../src/utils/inlinePayloadRef.js');
    const stored = resolveInlinePayloadRef(sc.mapboxRender!.ref!);
    expect(stored?.layers).toHaveLength(1);
    expect(stored?.markers).toHaveLength(2);
  });

  it('inlines the payload alongside the ref for small payloads (hosts with no resources/read)', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const token = tokenFor('account-test-render-map-inline');
    const result = await tool.run(
      {
        summary: 'Inline test',
        layers: [
          {
            id: 'route',
            type: 'line',
            data: {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-77, 38],
                  [-76, 39]
                ]
              },
              properties: {}
            }
          }
        ],
        markers: [{ coordinates: [-77, 38], style: 'start' }]
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token } } } as any
    );

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      mapboxRender?: {
        ref?: string;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        layers?: any[];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        markers?: any[];
        summary?: string;
      };
    };
    // A host (e.g. ChatGPT) that delivers structuredContent to the iframe
    // but has no resources/read at all can render straight from this,
    // without ever dereferencing sc.mapboxRender.ref.
    expect(sc.mapboxRender?.layers).toHaveLength(1);
    expect(sc.mapboxRender?.layers?.[0]).toMatchObject({ id: 'route' });
    expect(sc.mapboxRender?.markers).toHaveLength(1);
    expect(sc.mapboxRender?.summary).toBe('Inline test');
  });

  it('omits the inline payload for large payloads, keeping only the ref', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const token = tokenFor('account-test-render-map-large');
    const bigCoordinates: [number, number][] = Array.from(
      { length: 6000 },
      (_, i) => [-77 + i * 0.0001, 38 + i * 0.0001]
    );
    const result = await tool.run(
      {
        summary: 'Huge test',
        layers: [
          {
            id: 'route',
            type: 'line',
            data: {
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: bigCoordinates },
              properties: {}
            }
          }
        ]
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token } } } as any
    );

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mapboxRender?: { ref?: string; layers?: any[] };
    };
    expect(sc.mapboxRender?.ref).toMatch(/^mapbox:\/\/temp\/map-payload-/);
    expect(sc.mapboxRender?.layers).toBeUndefined();
    // ChatGPT won't let the widget read the mapbox://temp/ ref, so the
    // payload rides in _meta, which the widget gets and the model doesn't.
    const meta = result._meta as {
      ui?: { payload?: { summary?: string; layers?: unknown[] } };
    };
    expect(meta.ui?.payload?.summary).toBe('Huge test');
    expect(meta.ui?.payload?.layers).toHaveLength(1);
  });

  it('rejects coordinates that are not [lng, lat] pairs', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      markers: [{ coordinates: [-77], style: 'pin' }]
    });
    expect(result.isError).toBe(true);
  });

  it('reports that the published tileset is still loading', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      layers: [
        {
          id: 'oaks',
          type: 'circle',
          tileset: 'penny.trees',
          sourceLayer: 'trees'
        }
      ]
    });
    expect(result.isError).toBe(false);
    expect(result.content[0]).toMatchObject({
      text: expect.stringMatching(
        /^Prepared map .*Tileset layers are still loading\./
      )
    });
    expect(
      (result.structuredContent as { layer_count: number }).layer_count
    ).toBe(1);
  });

  it.each([
    ['an empty id', { id: '', tileset: 'penny.trees', sourceLayer: 'trees' }],
    [
      'both data and a tileset',
      {
        data: { type: 'FeatureCollection', features: [] },
        tileset: 'penny.trees',
        sourceLayer: 'trees'
      }
    ],
    ['neither data nor a tileset', {}],
    ['null data and no tileset', { data: null }],
    [
      'null data alongside a tileset',
      { data: null, tileset: 'penny.trees', sourceLayer: 'trees' }
    ],
    ['a tileset without its source layer', { tileset: 'penny.trees' }],
    ['an empty source layer', { tileset: 'penny.trees', sourceLayer: '' }],
    [
      'a source layer over 64 characters',
      { tileset: 'penny.trees', sourceLayer: 'a'.repeat(65) }
    ]
  ])('rejects a layer with %s', async (_, fields) => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      layers: [{ id: 'oaks', type: 'circle', ...fields }]
    });
    expect(result.isError).toBe(true);
  });

  it.each(['Parcels 2024', 'roads.main', 'forêt'])(
    'accepts the source layer name %s',
    async (sourceLayer) => {
      const tool = new RenderMapTool({ httpRequest: vi.fn() });
      const result = await tool.run({
        layers: [
          { id: 'oaks', type: 'circle', tileset: 'penny.trees', sourceLayer }
        ]
      });
      expect(result.isError).toBe(false);
    }
  );

  it('accepts a payload with only markers (no layers)', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      summary: 'Search results',
      markers: [
        { coordinates: [-77, 38], style: 'pin', popup: 'Result 1' },
        { coordinates: [-76, 39], style: 'pin', popup: 'Result 2' }
      ]
    });
    expect(result.isError).toBe(false);
    const sc = result.structuredContent as { layer_count: number };
    expect(sc.layer_count).toBe(0);
  });

  it('resolves a payload_ref into a renderable payload', async () => {
    const { storeMapPayload } =
      await import('../../../src/utils/storeMapPayload.js');
    const account = 'account-test-render-map-ref';
    const owner = ownerKeyFor(account);
    const ref = storeMapPayload(
      {
        summary: 'Cached route',
        layers: [
          {
            id: 'route',
            type: 'line',
            data: {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-77, 38],
                  [-76, 39]
                ]
              },
              properties: {}
            }
          }
        ]
      },
      owner
    );

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const token = tokenFor(account);
    const result = await tool.run(
      { payload_refs: [ref] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token } } } as any
    );
    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      summary?: string;
    };
    expect(sc.layer_count).toBe(1);
    expect(sc.summary).toBe('Cached route');
  });

  it('merges multiple payload_refs into a single map', async () => {
    const { storeMapPayload } =
      await import('../../../src/utils/storeMapPayload.js');
    const account = 'account-test-render-map-merge';
    const owner = ownerKeyFor(account);
    const a = storeMapPayload(
      {
        summary: 'Iso A',
        layers: [
          {
            id: 'a',
            type: 'fill',
            data: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [-77, 38],
                    [-76, 38],
                    [-76, 39],
                    [-77, 39],
                    [-77, 38]
                  ]
                ]
              },
              properties: {}
            }
          }
        ]
      },
      owner
    );
    const b = storeMapPayload(
      {
        summary: 'Iso B',
        layers: [
          {
            id: 'a', // colliding id → should be renamed during merge
            type: 'fill',
            data: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [-78, 38],
                    [-77, 38],
                    [-77, 39],
                    [-78, 39],
                    [-78, 38]
                  ]
                ]
              },
              properties: {}
            }
          }
        ]
      },
      owner
    );

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const token = tokenFor(account);
    const result = await tool.run(
      { payload_refs: [a, b] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token } } } as any
    );
    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      summary?: string;
    };
    expect(sc.layer_count).toBe(2);
    expect(sc.summary).toBe('Iso A · Iso B');
  });

  it('tells the LLM to re-run upstream tools when all payload_refs are stale/unknown', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run(
      { payload_refs: ['mapbox://temp/map-payload-does-not-exist'] },

      {
        http: { authInfo: { token: tokenFor('account-test-render-map-stale') } }
      } as any
    );
    expect(result.isError).toBe(true);
    const text = (
      result.content[0] as { type: 'text'; text: string }
    ).text.toLowerCase();
    expect(text).toContain('expired');
    expect(text).toContain('re-run the tool');
  });

  it('renders with a note when some payload_refs resolve and others are stale', async () => {
    const { storeMapPayload } =
      await import('../../../src/utils/storeMapPayload.js');
    const account = 'account-test-render-map-partial';
    const owner = ownerKeyFor(account);
    const goodRef = storeMapPayload(
      {
        summary: 'Still fresh',
        layers: [
          {
            id: 'route',
            type: 'line',
            data: {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-77, 38],
                  [-76, 39]
                ]
              },
              properties: {}
            }
          }
        ]
      },
      owner
    );

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const token = tokenFor(account);
    const result = await tool.run(
      { payload_refs: [goodRef, 'mapbox://temp/map-payload-stale-one'] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token } } } as any
    );
    expect(result.isError).toBe(false);
    const sc = result.structuredContent as { layer_count: number };
    expect(sc.layer_count).toBe(1);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('1 payload ref could not be resolved');
    expect(text).toContain('Re-run the source tool');
  });

  // Regression: in the ChatGPT app a hand-written isochrone ref with no
  // contours plus a `summary` returned isError: false, because the summary
  // alone counted as renderable — the map drew an empty globe and the LLM
  // described an isochrone the user never saw.
  it('errors when the only data ref is unresolved, even with a summary', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const badRef = buildSelfFetchRef('isochrone', {
      profile: 'mapbox/driving-traffic',
      coordinates: { longitude: -122.119931, latitude: 47.683984 },
      contours_minutes: 15,
      generalize: 2000
    });
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run(
      { payload_refs: [badRef], summary: '15-min drive-time area' },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { http: { authInfo: { token: tokenFor('alice') } } } as any
    );
    expect(result.isError).toBe(true);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain(
      'none of the provided payload_refs could be resolved'
    );
    expect(text).toContain('mapboxRender.ref values verbatim');
  });

  it('renders a union_tool compute ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildComputeRef } =
      await import('../../../src/utils/computeRef.js');
    const ref = buildComputeRef('union', [
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [2, 0],
              [2, 2],
              [0, 2],
              [0, 0]
            ]
          ]
        }
      },
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [1, 1],
              [3, 1],
              [3, 3],
              [1, 3],
              [1, 1]
            ]
          ]
        }
      }
    ]);

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    // Deliberately no authInfo/owner — a compute ref carries its own
    // inputs, so unlike a mapbox://temp/ ref it never needs one to resolve.
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as { layer_count: number };
    // 2 inputs × (fill + line) + result (fill + line) = 6 layers
    expect(sc.layer_count).toBe(6);
  });

  it('passes through a directions self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('directions', {
      coordinates: [
        { longitude: -77, latitude: 38 },
        { longitude: -76, latitude: 39 }
      ],
      routing_profile: 'mapbox/driving-traffic'
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    // Deliberately no authInfo/owner — a self-fetch ref carries its own
    // params, so unlike a mapbox://temp/ ref it never needs one to resolve.
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    // No layers server-side — the iframe fetches and draws the route
    // itself once it loads.
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'directions',
        params: expect.objectContaining({
          routing_profile: 'mapbox/driving-traffic'
        })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('passes through an isochrone self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('isochrone', {
      coordinates: { longitude: -74.006, latitude: 40.7128 },
      profile: 'mapbox/driving',
      contours_minutes: [10]
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'isochrone',
        params: expect.objectContaining({
          profile: 'mapbox/driving',
          contours_minutes: [10]
        })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('passes through a map_matching self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('map_matching', {
      coordinates: [
        { longitude: -122.4194, latitude: 37.7749 },
        { longitude: -122.4195, latitude: 37.775 }
      ],
      profile: 'driving'
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'map_matching',
        params: expect.objectContaining({ profile: 'driving' })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('passes through a search self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('search', {
      q: 'coffee',
      proximity: { longitude: -122.4194, latitude: 37.7749 }
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'search',
        params: expect.objectContaining({ q: 'coffee' })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('passes through a category_search self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('category_search', {
      category: 'cafe',
      proximity: { longitude: -122.42, latitude: 37.78 }
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'category_search',
        params: expect.objectContaining({ category: 'cafe' })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('passes through a ground_location self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('ground_location', {
      longitude: -122.419,
      latitude: 37.759,
      geocodeTypes: 'neighborhood,locality,place',
      poi: { query: 'coffee', limit: 10 }
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'ground_location',
        params: expect.objectContaining({
          geocodeTypes: 'neighborhood,locality,place'
        })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('passes through an optimization self-fetch ref with no owner and no prior server-side state (simulated restart)', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('optimization', {
      coordinates: [
        { longitude: -122.4194, latitude: 37.7749 },
        { longitude: -122.4195, latitude: 37.775 }
      ],
      profile: 'mapbox/driving',
      roundtrip: true
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ payload_refs: [ref] });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { selfFetch?: unknown[] };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.selfFetch).toEqual([
      {
        tool: 'optimization',
        params: expect.objectContaining({ profile: 'mapbox/driving' })
      }
    ]);
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('will also fetch and draw');
  });

  it('accepts a baseMapConfig-only call with no layers/markers/refs', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      baseMapConfig: { colorWater: '#ff0000' }
    });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { baseMapConfig?: Record<string, unknown> };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.baseMapConfig).toEqual({ colorWater: '#ff0000' });
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('Updated the base map style');
  });

  // ChatGPT opens the thread entrypoint with {}.
  it('opens an empty map for {}', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({});

    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      explorer: true,
      layer_count: 0,
      marker_count: 0,
      mapboxRender: { layers: [], markers: [] }
    });
    // A model that calls it empty by mistake still learns what to pass.
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('payload_refs');
  });

  // Only the empty call opens the empty map: arguments that draw nothing
  // are a mistake the model should hear about.
  it.each([
    ['a camera alone', { camera: { center: [2.35, 48.85], zoom: 12 } }],
    ['empty payload_refs', { payload_refs: [] }]
  ])('still errors for %s', async (_name, input) => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run(input);

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('nothing to render');
  });

  it('still errors when the only refs given cannot be resolved', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      payload_refs: ['mapbox://temp/does-not-exist']
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  });

  it('is a thread entrypoint that opens next to the chat', () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    expect(tool.annotations.title).toBe('Mapbox Map');
    expect(tool.meta['openai/ui']).toEqual({
      entrypoints: [{ type: 'thread' }],
      preferredModelDisplayMode: 'fullscreen'
    });
  });

  // ChatGPT's "+" menu shows the tool's icon, else the wide server logo.
  it('has a square icon for the entrypoint', () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    expect(tool.icons).toEqual([
      expect.objectContaining({ mimeType: 'image/svg+xml', sizes: ['any'] })
    ]);
  });

  const chatGpt = {
    mcpReq: { _meta: { 'openai/userLocation': { city: 'Helsinki' } } }
  } as never;
  const allText = (result: { content: unknown[] }) =>
    result.content.map((c) => (c as { text: string }).text).join(' ');

  // In ChatGPT the map stays open in a tab, so a second render_map_tool
  // call piles up tabs.
  it("in ChatGPT, names the open map's tools in the result", async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run(
      { markers: [{ coordinates: [24.94, 60.17] }] },
      chatGpt
    );
    const text = allText(result);
    for (const name of ['redraw_map', 'search_map', 'add_places', 'move_map'])
      expect(text).toContain(name);
    expect(text).toContain('opens a duplicate tab');
    // The server can't see where the map is shown or whether the tools
    // exist, so the hint leaves the model a way to draw a new map.
    expect(text).toContain('If this map is open in a tab next to the chat');
    expect(text).toContain('When they are not, call render_map_tool again');
    // The tools are named directly, not left for the model to discover.
    expect(text).not.toContain('look them up');
  });

  it('adds nothing about the open map elsewhere', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      markers: [{ coordinates: [24.94, 60.17] }]
    });
    expect(allText(result)).not.toContain('redraw_map');
  });

  it('carries baseMapConfig through when merged with a payload_ref', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('isochrone', {
      coordinates: { longitude: -122.4194, latitude: 37.7749 },
      contours_minutes: [10]
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      payload_refs: [ref],
      baseMapConfig: { lightPreset: 'night' }
    });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      mapboxRender?: { baseMapConfig?: Record<string, unknown> };
    };
    expect(sc.mapboxRender?.baseMapConfig).toEqual({ lightPreset: 'night' });
  });

  it('accepts a baseStyle-only call with no layers/markers/refs', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      baseStyle: 'standard-satellite'
    });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      layer_count: number;
      mapboxRender?: { baseStyle?: string };
    };
    expect(sc.layer_count).toBe(0);
    expect(sc.mapboxRender?.baseStyle).toBe('standard-satellite');
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(text).toContain('Updated the base map style');
  });

  it('carries baseStyle through when merged with a payload_ref', async () => {
    const { buildSelfFetchRef } =
      await import('../../../src/utils/selfFetchRef.js');
    const ref = buildSelfFetchRef('isochrone', {
      coordinates: { longitude: -122.4194, latitude: 37.7749 },
      contours_minutes: [10]
    });

    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({
      payload_refs: [ref],
      baseStyle: 'standard-satellite'
    });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      mapboxRender?: { baseStyle?: string };
    };
    expect(sc.mapboxRender?.baseStyle).toBe('standard-satellite');
  });

  it('accepts a showTraffic-only call and carries it through the inline ref', async () => {
    const { resolveInlinePayloadRef } =
      await import('../../../src/utils/inlinePayloadRef.js');
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ showTraffic: true });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      mapboxRender?: { showTraffic?: boolean; ref?: string };
    };
    expect(sc.mapboxRender?.showTraffic).toBe(true);
    expect(sc.mapboxRender?.ref).toBeDefined();
    expect(resolveInlinePayloadRef(sc.mapboxRender!.ref!)?.showTraffic).toBe(
      true
    );
  });

  it('carries showTraffic: false through so the model can turn traffic off', async () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    const result = await tool.run({ showTraffic: false });

    expect(result.isError).toBe(false);
    const sc = result.structuredContent as {
      mapboxRender?: { showTraffic?: boolean };
    };
    expect(sc.mapboxRender?.showTraffic).toBe(false);
  });

  it('tells the model it can show live traffic', () => {
    const tool = new RenderMapTool({ httpRequest: vi.fn() });
    expect(tool.description).toContain('showTraffic: true');
  });

  describe('open map hint in ChatGPT', () => {
    const run = (input: object) =>
      new RenderMapTool({ httpRequest: vi.fn() }).run(input, {
        http: { authInfo: { token: tokenFor('account-hint') } },
        mcpReq: { _meta: { 'openai/userLocation': { city: 'Helsinki' } } }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
    const texts = (r: Awaited<ReturnType<typeof run>>) =>
      (r.content as { type: string; text: string }[]).map((c) => c.text);

    it('keeps the summary as the first text, which redraw_map relays', async () => {
      const result = await run({ markers: [{ coordinates: [-77, 38] }] });
      expect(texts(result)[0]).toMatch(/^Rendered map with/);
      expect(texts(result)[0]).not.toContain('redraw_map');
    });

    it('names the tools for the empty map too', async () => {
      const result = await run({});
      expect(texts(result).some((t) => t.includes('redraw_map'))).toBe(true);
    });
  });
});
