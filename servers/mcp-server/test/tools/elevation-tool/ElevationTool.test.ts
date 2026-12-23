// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature';

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import { ElevationTool } from '../../../src/tools/elevation-tool/ElevationTool.js';
import {
  CLIMB_THRESHOLD_M,
  MAX_TILES,
  RATE_LIMIT_RETRY_DELAY_MS,
  chooseZoom,
  retryZoom,
  climbAndDescent,
  samplePath,
  type LngLat
} from '../../../src/tools/elevation-tool/terrain.js';
import { buildSelfFetchRef } from '../../../src/utils/selfFetchRef.js';
import { resolveInlinePayloadRef } from '../../../src/utils/inlinePayloadRef.js';
import { terrainTile } from './pngFixtures.js';

// Zoom 14 tile 2620/6332 covers part of downtown San Francisco.
const TILE = { z: 14, x: 2620, y: 6332 };
const tileLng = (x: number) => (x / 2 ** TILE.z) * 360 - 180;
const tileLat = (y: number) => {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** TILE.z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
};
const WEST = tileLng(TILE.x);
const EAST = tileLng(TILE.x + 1);
const MID_LAT = (tileLat(TILE.y) + tileLat(TILE.y + 1)) / 2;
// Just inside the tile's west and east edges.
const INSET = (EAST - WEST) / 100;

function tileResponse(png: Buffer) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    arrayBuffer: async () =>
      png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)
  };
}

/** Every tile request gets the same tile. */
function setupTiles(height: (x: number, y: number) => number) {
  const png = terrainTile(height);
  const setup = setupHttpRequest();
  setup.mockHttpRequest.mockImplementation(async () => tileResponse(png));
  return setup;
}

function textOf(result: { content: Array<{ type: string; text?: string }> }) {
  return result.content[0].text as string;
}

describe('ElevationTool', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the height at each point from the terrain tile', async () => {
    const { httpRequest, mockHttpRequest } = setupTiles(() => 123.4);

    const result = await new ElevationTool({ httpRequest }).run({
      points: [
        { longitude: WEST + INSET, latitude: MID_LAT },
        { longitude: EAST - INSET, latitude: MID_LAT }
      ]
    });

    expect(result.isError).toBe(false);
    assertHeadersSent(mockHttpRequest);
    const url = new URL(mockHttpRequest.mock.calls[0][0]);
    expect(url.pathname).toBe(
      `/v4/mapbox.mapbox-terrain-dem-v1/14/${TILE.x}/${TILE.y}.pngraw`
    );
    expect(url.searchParams.get('access_token')).toBe(
      process.env.MAPBOX_ACCESS_TOKEN
    );
    const sc = result.structuredContent as {
      points: Array<{ elevation_m: number }>;
      mapboxRender: { ref: string };
    };
    expect(sc.points.map((p) => p.elevation_m)).toEqual([123.4, 123.4]);
    expect(textOf(result)).toContain('1. 123 m');
    expect(textOf(result)).toContain(sc.mapboxRender.ref);
    expect(resolveInlinePayloadRef(sc.mapboxRender.ref)?.markers).toHaveLength(
      2
    );
  });

  it('interpolates between pixels', async () => {
    // Height = column, so a point's height tracks how far east it is.
    const { httpRequest } = setupTiles((x) => x);
    const result = await new ElevationTool({ httpRequest }).run({
      points: [{ longitude: (WEST + EAST) / 2, latitude: MID_LAT }]
    });
    const sc = result.structuredContent as {
      points: Array<{ elevation_m: number }>;
    };
    // The tile's middle is between pixel centers 127 and 128.
    expect(sc.points[0].elevation_m).toBeCloseTo(127.5, 1);
  });

  it('measures climb, descent and the high and low points along a path', async () => {
    const { httpRequest, mockHttpRequest } = setupTiles((x) => x);

    const result = await new ElevationTool({ httpRequest }).run({
      path: [
        { longitude: WEST + INSET, latitude: MID_LAT },
        { longitude: EAST - INSET, latitude: MID_LAT }
      ]
    });

    expect(result.isError).toBe(false);
    // One tile, fetched once however many samples fall in it.
    expect(mockHttpRequest).toHaveBeenCalledTimes(1);
    const path = (
      result.structuredContent as {
        zoom: number;
        path: {
          climb_m: number;
          descent_m: number;
          sample_count: number;
          start: { elevation_m: number };
          highest: { elevation_m: number; longitude: number };
          lowest: { elevation_m: number };
          profile: unknown[];
        };
      }
    ).path;
    expect(path.start.elevation_m).toBeCloseTo(2, 0);
    expect(path.highest.elevation_m).toBeCloseTo(253, 0);
    expect(path.highest.longitude).toBeCloseTo(EAST - INSET, 6);
    expect(path.climb_m).toBeGreaterThan(245);
    expect(path.descent_m).toBe(0);
    expect(path.sample_count).toBeGreaterThan(100);
    expect(path.profile.length).toBeLessThanOrEqual(51);

    const ref = (result.structuredContent as { mapboxRender: { ref: string } })
      .mapboxRender.ref;
    const payload = resolveInlinePayloadRef(ref);
    expect(payload?.layers[0]).toMatchObject({ id: 'elevation-path' });
    expect(payload?.markers?.map((m) => m.label)).toEqual(['▲', '▼']);
    expect(payload?.summary).toContain('Climb');
  });

  it('fetches the route for a directions ref and samples it', async () => {
    const png = terrainTile(() => 50);
    const route = [
      [WEST + INSET, MID_LAT],
      [EAST - INSET, MID_LAT]
    ];
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockImplementation(async (url: string) =>
      url.includes('/directions/v5/')
        ? {
            ok: true,
            status: 200,
            json: async () => ({
              routes: [{ geometry: { coordinates: route } }]
            })
          }
        : tileResponse(png)
    );
    const ref = buildSelfFetchRef('directions', {
      coordinates: [
        { longitude: route[0][0], latitude: route[0][1] },
        { longitude: route[1][0], latitude: route[1][1] }
      ],
      routing_profile: 'mapbox/cycling'
    });

    const result = await new ElevationTool({ httpRequest }).run({
      route_ref: ref
    });

    expect(result.isError).toBe(false);
    const directionsUrl = mockHttpRequest.mock.calls[0][0] as string;
    expect(directionsUrl).toContain('/directions/v5/mapbox/cycling/');
    expect(directionsUrl).toContain('geometries=geojson');
    const sc = result.structuredContent as {
      path: { climb_m: number; distance_m: number };
      mapboxRender: { ref: string };
    };
    expect(sc.path.climb_m).toBe(0);
    expect(sc.path.distance_m).toBeGreaterThan(1000);
    // The route itself isn't copied into the elevation map; the text says
    // to pass the route's ref alongside.
    expect(resolveInlinePayloadRef(sc.mapboxRender.ref)?.layers).toEqual([]);
    expect(textOf(result)).toContain("pass the route's ref alongside");
  });

  it('reads the line behind a map_matching_tool ref, joining matched pieces', async () => {
    // A recorded run that matched in two pieces (a gap in the trace).
    const pieces: LngLat[][] = [
      [
        [WEST + INSET, MID_LAT],
        [WEST + 3 * INSET, MID_LAT]
      ],
      [
        [WEST + 50 * INSET, MID_LAT],
        [EAST - INSET, MID_LAT]
      ]
    ];
    const png = terrainTile((x) => x);
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockImplementation(async (url: string) =>
      url.includes('/matching/v5/')
        ? {
            ok: true,
            status: 200,
            json: async () => ({
              code: 'Ok',
              matchings: pieces.map((coordinates) => ({
                geometry: { type: 'LineString', coordinates }
              }))
            })
          }
        : tileResponse(png)
    );
    const ref = buildSelfFetchRef('map_matching', {
      coordinates: [pieces[0][0], pieces[1][1]].map(
        ([longitude, latitude]) => ({
          longitude,
          latitude
        })
      ),
      profile: 'walking',
      timestamps: [1700000000, 1700000900]
    });

    const result = await new ElevationTool({ httpRequest }).run({
      route_ref: ref
    });

    expect(result.isError).toBe(false);
    const matchingUrl = new URL(mockHttpRequest.mock.calls[0][0] as string);
    expect(matchingUrl.pathname).toContain('/matching/v5/mapbox/walking/');
    expect(matchingUrl.searchParams.get('geometries')).toBe('geojson');
    expect(matchingUrl.searchParams.get('overview')).toBe('full');
    expect(matchingUrl.searchParams.get('timestamps')).toBe(
      '1700000000;1700000900'
    );
    const sc = result.structuredContent as {
      path: { distance_m: number; climb_m: number; end: { longitude: number } };
    };
    // Both pieces are read, so the line ends at the second piece's end.
    expect(sc.path.end.longitude).toBeCloseTo(EAST - INSET, 6);
    expect(sc.path.climb_m).toBeGreaterThan(0);
    expect(textOf(result)).toContain("pass the route's ref alongside");
  });

  it('reports a map matching ref that matched nothing', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 'NoMatch' })
    }));
    const result = await new ElevationTool({ httpRequest }).run({
      route_ref: buildSelfFetchRef('map_matching', {
        coordinates: [
          { longitude: 0, latitude: 0 },
          { longitude: 0.01, latitude: 0.01 }
        ],
        profile: 'walking'
      })
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('matched no line');
    expect(textOf(result)).toContain('NoMatch');
  });

  it('rejects a ref that is not a route', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    const result = await new ElevationTool({ httpRequest }).run({
      route_ref: buildSelfFetchRef('isochrone', {
        coordinates: { longitude: 0, latitude: 0 },
        contours_minutes: [5]
      })
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'not a directions_tool or map_matching_tool ref'
    );
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [
      {
        points: [{ longitude: 0, latitude: 0 }],
        path: [
          { longitude: 0, latitude: 0 },
          { longitude: 1, latitude: 1 }
        ]
      }
    ]
  ])('needs exactly one of points, path or route_ref', async (input) => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    const result = await new ElevationTool({ httpRequest }).run(input);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('exactly one');
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });

  it('explains a refused token', async () => {
    const { httpRequest } = setupHttpRequest({
      ok: false,
      status: 401,
      statusText: 'Unauthorized'
    });
    const result = await new ElevationTool({ httpRequest }).run({
      points: [{ longitude: WEST + INSET, latitude: MID_LAT }]
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('refused the access token (401)');
  });

  describe('when terrain tiles answer 429', () => {
    // About 9 km across San Francisco: several zoom 14 tiles.
    const crossTown = [
      { longitude: -122.51, latitude: 37.77 },
      { longitude: -122.4, latitude: 37.79 }
    ];
    const tooMany = {
      ok: false,
      status: 429,
      statusText: 'Too Many Requests'
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('retries once at a coarser zoom after a pause, and reports that zoom', async () => {
      vi.useFakeTimers();
      const png = terrainTile(() => 10);
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      // Every request at zoom 14 is refused; coarser tiles load.
      mockHttpRequest.mockImplementation(async (url: string) =>
        url.includes('/14/') ? tooMany : tileResponse(png)
      );

      const pending = new ElevationTool({ httpRequest }).run({
        path: crossTown
      });
      await vi.advanceTimersByTimeAsync(RATE_LIMIT_RETRY_DELAY_MS);
      const result = await pending;

      expect(result.isError).toBe(false);
      const out = result.structuredContent as {
        zoom: number;
        resolution_m: number;
      };
      expect(out.zoom).toBeLessThan(14);
      const urls = mockHttpRequest.mock.calls.map((c) => c[0] as string);
      const first = urls.filter((u) => u.includes('/14/')).length;
      const retried = urls.filter((u) => !u.includes('/14/')).length;
      // Fetching stopped after the first wave of 429s.
      expect(first).toBeLessThanOrEqual(4);
      expect(retried).toBeGreaterThan(0);
    });

    it("names both tries' sizes when the retry is refused too", async () => {
      vi.useFakeTimers();
      const { httpRequest, mockHttpRequest } = setupHttpRequest(tooMany);

      const pending = new ElevationTool({ httpRequest }).run({
        path: crossTown
      });
      await vi.advanceTimersByTimeAsync(RATE_LIMIT_RETRY_DELAY_MS);
      const result = await pending;

      expect(result.isError).toBe(true);
      const match = textOf(result).match(
        /Terrain tile request failed: 429 Too Many Requests \(one of (\d+) tiles? at zoom (\d+), retried after a 429 on one of (\d+) tiles? at zoom (\d+)\)/
      );
      expect(match).not.toBeNull();
      const [, retryTiles, retryZoom, firstTiles, firstZoom] =
        match!.map(Number);
      expect(firstZoom).toBe(14);
      expect(retryZoom).toBeLessThan(firstZoom);
      expect(retryTiles).toBeLessThan(firstTiles);
      // Two attempts, each stopping after its first wave.
      expect(mockHttpRequest.mock.calls.length).toBeLessThanOrEqual(8);
    });

    const refused = (headers: Record<string, string>, body?: string) => ({
      ...tooMany,
      headers: new Headers(headers),
      text: async () => body ?? ''
    });

    // Hosted sees -1, with a reset a minute out, on every request from some accounts.
    it.each(['0', '-1'])(
      "doesn't retry when the account's limit is %s, and says not to call again",
      async (limit) => {
        const { httpRequest, mockHttpRequest } = setupHttpRequest();
        mockHttpRequest.mockImplementation(async () =>
          refused(
            {
              'x-rate-limit-limit': limit,
              'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + 60)
            },
            JSON.stringify({ message: 'Rate limit exceeded' })
          )
        );

        const result = await new ElevationTool({ httpRequest }).run({
          path: crossTown
        });

        expect(result.isError).toBe(true);
        const text = textOf(result);
        expect(text).toMatch(
          new RegExp(
            `^Terrain tile request failed: 429 Too Many Requests \\(one of \\d+ tiles at zoom 14\\) \\[limit ${limit}, resets [^\\]]+\\]: Rate limit exceeded`
          )
        );
        expect(text).toContain("isn't allowed any terrain tile requests");
        expect(text).toContain("don't retry");
        // Not "wait for the reset": the next window refuses it too.
        expect(text).not.toContain('until');
        // One wave of fetches and no coarser retry.
        expect(mockHttpRequest.mock.calls.length).toBeLessThanOrEqual(4);
        expect(
          mockHttpRequest.mock.calls.every((c) =>
            (c[0] as string).includes('/14/')
          )
        ).toBe(true);
      }
    );

    it("doesn't retry when the rate limit window ends well after the pause", async () => {
      const reset = Math.ceil(Date.now() / 1000) + 60;
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      mockHttpRequest.mockImplementation(async () =>
        refused({
          'x-rate-limit-limit': '100',
          'x-rate-limit-reset': String(reset)
        })
      );

      const result = await new ElevationTool({ httpRequest }).run({
        path: crossTown
      });

      expect(result.isError).toBe(true);
      const until = new Date(reset * 1000).toISOString();
      expect(textOf(result)).toContain(`[limit 100, resets ${until}]`);
      expect(textOf(result)).toContain(`until ${until}`);
      expect(
        mockHttpRequest.mock.calls.every((c) =>
          (c[0] as string).includes('/14/')
        )
      ).toBe(true);
    });

    it('keeps tokens out of the error when the body echoes one', async () => {
      const { httpRequest } = setupHttpRequest(
        refused(
          {},
          'Too many requests for https://api.mapbox.com/v4/x.pngraw?access_token=pk.eyJabc.def'
        )
      );
      const result = await new ElevationTool({ httpRequest }).run({
        points: [{ longitude: WEST + INSET, latitude: MID_LAT }]
      });

      expect(textOf(result)).toContain('access_token=***');
      expect(textOf(result)).not.toContain('eyJabc');
    });

    it('does not retry a single tile, which no coarser zoom makes cheaper', async () => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest(tooMany);
      const result = await new ElevationTool({ httpRequest }).run({
        points: [{ longitude: WEST + INSET, latitude: MID_LAT }]
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('(one of 1 tile at zoom 14)');
      expect(mockHttpRequest).toHaveBeenCalledTimes(1);
    });
  });

  it('never prints -0', async () => {
    const { httpRequest } = setupTiles(() => -0.04);
    const result = await new ElevationTool({ httpRequest }).run({
      points: [{ longitude: WEST + INSET, latitude: MID_LAT }]
    });
    expect(textOf(result)).toContain('0 m at');
    expect(textOf(result)).not.toContain('-0');
  });
});

describe('terrain sampling', () => {
  it('samples a path at the given spacing and keeps its end', () => {
    const line: LngLat[] = [
      [0, 0],
      [0.01, 0]
    ];
    const samples = samplePath(line, 100);
    // About 1112 m long: samples at 0, 100, ..., 1100, then the end.
    expect(samples).toHaveLength(13);
    expect(samples[1].distance).toBe(100);
    expect(samples[samples.length - 1].point).toEqual([0.01, 0]);
    expect(samples[samples.length - 1].distance).toBeCloseTo(1112, 0);
  });

  it('drops the zoom for long paths so a call stays a few dozen tiles', () => {
    const short: LngLat[] = [
      [-122.42, 37.77],
      [-122.41, 37.78]
    ];
    expect(chooseZoom(short)).toBe(14);

    // San Francisco to Los Angeles, sampled every few km.
    const long: LngLat[] = Array.from({ length: 200 }, (_, i) => [
      -122.42 + (4.18 * i) / 199,
      37.77 - (3.72 * i) / 199
    ]);
    const zoom = chooseZoom(long);
    expect(zoom).toBeLessThan(14);
    const n = 2 ** zoom;
    const tiles = new Set(
      long.map(([lng, lat]) => {
        const rad = (lat * Math.PI) / 180;
        const x = Math.floor(((lng + 180) / 360) * n);
        const y = Math.floor(
          ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
        );
        return `${x}/${y}`;
      })
    );
    expect(tiles.size).toBeLessThanOrEqual(MAX_TILES);
  });

  it('retries at a zoom with at most a quarter of the tiles', () => {
    const line: LngLat[] = Array.from({ length: 100 }, (_, i) => [
      -122.51 + (0.11 * i) / 99,
      37.77 + (0.02 * i) / 99
    ]);
    const tilesAt = (zoom: number) => {
      const n = 2 ** zoom;
      return new Set(
        line.map(([lng, lat]) => {
          const rad = (lat * Math.PI) / 180;
          const x = Math.floor(((lng + 180) / 360) * n);
          const y = Math.floor(
            ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
              n
          );
          return `${x}/${y}`;
        })
      ).size;
    };
    const zoom = retryZoom(line, 14) as number;
    expect(zoom).toBeLessThan(14);
    expect(tilesAt(zoom)).toBeLessThanOrEqual(
      Math.max(1, Math.floor(tilesAt(14) / 4))
    );
    expect(retryZoom([[-122.42, 37.77]], 14)).toBeUndefined();
  });

  it('ignores swings smaller than the threshold', () => {
    const small = CLIMB_THRESHOLD_M / 2;
    // Flat ground with DEM noise: no climb at all.
    expect(climbAndDescent([10, 10 + small, 10, 10 + small, 10])).toEqual({
      climb: 0,
      descent: 0
    });
    // A real hill counts in full.
    expect(climbAndDescent([10, 20, 30, 25, 15])).toEqual({
      climb: 20,
      descent: 15
    });
  });
});
