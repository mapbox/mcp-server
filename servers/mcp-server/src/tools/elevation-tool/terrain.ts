// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { HttpRequest } from '../../utils/types.js';
import { decodePng } from './decodePng.js';

export const TERRAIN_TILESET = 'mapbox.mapbox-terrain-dem-v1';
export const MAX_ZOOM = 14;
const MIN_ZOOM = 5;
/** Most tiles one call may fetch; the zoom drops until the path fits. */
export const MAX_TILES = 48;
// Terrain tiles answer bursts with 429s, so fetch a few at a time.
const TILE_FETCH_CONCURRENCY = 4;
/** Pause before the one retry at a coarser zoom after a 429. */
export const RATE_LIMIT_RETRY_DELAY_MS = 1000;
const EARTH_RADIUS_M = 6371008.8;
/** Swings smaller than this don't count toward climb or descent. */
export const CLIMB_THRESHOLD_M = 2;

export type LngLat = [number, number];

/** Tile coordinates of a point at `zoom`, with the fraction kept. */
function tileXY(point: LngLat, zoom: number): { x: number; y: number } {
  const n = 2 ** zoom;
  const lat = Math.max(-85.0511, Math.min(85.0511, point[1]));
  const rad = (lat * Math.PI) / 180;
  return {
    x: ((point[0] + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  };
}

function tileKey(point: LngLat, zoom: number): string {
  const { x, y } = tileXY(point, zoom);
  const n = 2 ** zoom;
  return `${zoom}/${Math.min(n - 1, Math.floor(x))}/${Math.min(n - 1, Math.floor(y))}`;
}

/**
 * The most detailed zoom at which `points` need at most MAX_TILES tiles.
 * Long routes get a coarser zoom so a call stays a few dozen requests.
 */
export function chooseZoom(points: LngLat[]): number {
  for (let zoom = MAX_ZOOM; zoom > MIN_ZOOM; zoom--) {
    const tiles = new Set(points.map((p) => tileKey(p, zoom)));
    if (tiles.size <= MAX_TILES) return zoom;
  }
  return MIN_ZOOM;
}

/** Ground size of one 256 px tile pixel at `zoom` and `latitude`, in meters. */
export function pixelSizeMeters(zoom: number, latitude: number): number {
  return (
    (2 * Math.PI * EARTH_RADIUS_M * Math.cos((latitude * Math.PI) / 180)) /
    (256 * 2 ** zoom)
  );
}

export function haversineMeters(a: LngLat, b: LngLat): number {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface PathSample {
  point: LngLat;
  /** Distance along the path from its start, in meters. */
  distance: number;
}

/**
 * Points every `spacing` meters along a line, plus its last vertex.
 * Straight-line interpolation between vertices is fine at these distances.
 */
export function samplePath(line: LngLat[], spacing: number): PathSample[] {
  const samples: PathSample[] = [{ point: line[0], distance: 0 }];
  let travelled = 0;
  let next = spacing;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const segment = haversineMeters(a, b);
    while (segment > 0 && next <= travelled + segment) {
      const t = (next - travelled) / segment;
      samples.push({
        point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        distance: next
      });
      next += spacing;
    }
    travelled += segment;
  }
  const last = samples[samples.length - 1];
  if (travelled - last.distance > 0.5) {
    samples.push({ point: line[line.length - 1], distance: travelled });
  }
  return samples;
}

export function pathLength(line: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    total += haversineMeters(line[i - 1], line[i]);
  }
  return total;
}

interface Tile {
  size: number;
  heights: Float32Array;
}

/** Terrain-RGB: height = -10000 + (R * 65536 + G * 256 + B) * 0.1 meters. */
function decodeTile(bytes: Uint8Array): Tile {
  const png = decodePng(bytes);
  if (png.width !== png.height) throw new Error('Terrain tile is not square');
  const heights = new Float32Array(png.width * png.height);
  for (let i = 0; i < heights.length; i++) {
    const o = i * png.channels;
    heights[i] =
      -10000 +
      (png.pixels[o] * 65536 + png.pixels[o + 1] * 256 + png.pixels[o + 2]) *
        0.1;
  }
  return { size: png.width, heights };
}

/** Bilinear height between the four pixel centers around a point. */
function heightInTile(tile: Tile, fx: number, fy: number): number {
  const max = tile.size - 1;
  const px = Math.max(0, Math.min(max, fx * tile.size - 0.5));
  const py = Math.max(0, Math.min(max, fy * tile.size - 0.5));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(max, x0 + 1);
  const y1 = Math.min(max, y0 + 1);
  const tx = px - x0;
  const ty = py - y0;
  const h = (x: number, y: number) => tile.heights[y * tile.size + x];
  const top = h(x0, y0) * (1 - tx) + h(x1, y0) * tx;
  const bottom = h(x0, y1) * (1 - tx) + h(x1, y1) * tx;
  return top * (1 - ty) + bottom * ty;
}

export type TerrainOptions = {
  httpRequest: HttpRequest;
  accessToken: string;
  apiEndpoint: string;
  /** For tests; defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
};

/** The distinct tiles `points` fall in at `zoom`. */
function tileKeys(points: LngLat[], zoom: number): string[] {
  return [...new Set(points.map((p) => tileKey(p, zoom)))];
}

/**
 * Elevation in meters at each point, read from Mapbox's terrain DEM tiles
 * at `zoom`. Each tile is fetched once per call. Throws if a tile can't be
 * fetched or decoded, with the HTTP status when there is one, and fetches no
 * further tiles once one has failed.
 */
export async function elevationsAt(
  points: LngLat[],
  zoom: number,
  options: TerrainOptions
): Promise<number[]> {
  const keys = tileKeys(points, zoom);
  const tiles = new Map<string, Tile>();
  let index = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && index < keys.length) {
      const key = keys[index++];
      const url = new URL(
        `${options.apiEndpoint}v4/${TERRAIN_TILESET}/${key}.pngraw`
      );
      url.searchParams.set('access_token', options.accessToken);
      try {
        const response = await options.httpRequest(url.toString());
        if (!response.ok) {
          throw new TerrainTileError(
            response.status,
            response.statusText,
            keys.length,
            zoom,
            undefined,
            await refusalDetails(response)
          );
        }
        tiles.set(
          key,
          decodeTile(new Uint8Array(await response.arrayBuffer()))
        );
      } catch (error) {
        // Promise.all rejects on the first error, but the other workers would
        // keep fetching; after a 429 that only adds to the burst.
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(TILE_FETCH_CONCURRENCY, keys.length) },
      worker
    )
  );

  const n = 2 ** zoom;
  return points.map((p) => {
    const { x, y } = tileXY(p, zoom);
    const tx = Math.min(n - 1, Math.floor(x));
    const ty = Math.min(n - 1, Math.floor(y));
    const tile = tiles.get(`${zoom}/${tx}/${ty}`) as Tile;
    return heightInTile(tile, x - tx, y - ty);
  });
}

/** What a refused tile response says about why, when it says anything. */
export interface RefusalDetails {
  /** `x-rate-limit-limit`: requests allowed per window. Below 1 means none at all. */
  limit?: number;
  /** `x-rate-limit-reset`: when the window ends, in Unix seconds. */
  reset?: number;
  /** The response body's `message`, or its text, shortened. */
  message?: string;
}

function headerNumber(response: Response, name: string): number | undefined {
  const value = response.headers?.get?.(name);
  if (value === null || value === undefined || value.trim() === '') {
    return undefined;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

async function refusalDetails(
  response: Response
): Promise<RefusalDetails | undefined> {
  const details: RefusalDetails = {
    limit: headerNumber(response, 'x-rate-limit-limit'),
    reset: headerNumber(response, 'x-rate-limit-reset')
  };
  try {
    const text = (await response.text?.())?.trim();
    if (text) {
      let message = text;
      try {
        const body = JSON.parse(text) as { message?: unknown };
        if (typeof body.message === 'string') message = body.message;
      } catch {
        // Not JSON: keep the text.
      }
      details.message = message
        .replace(/\s+/g, ' ')
        // Never echo a token into an error that gets logged.
        .replace(/\b(pk|sk|tk)\.[\w.-]+/g, '$1.***')
        .replace(/(access_token=)[^&\s"]+/g, '$1***')
        .slice(0, 200);
    }
  } catch {
    // No readable body.
  }
  return details.limit === undefined &&
    details.reset === undefined &&
    details.message === undefined
    ? undefined
    : details;
}

/**
 * Whether the refusal allows no requests at all. Terrain tiles answer some
 * accounts with `x-rate-limit-limit: -1` on every request, as well as 0.
 */
export function allowsNoRequests(details?: RefusalDetails): boolean {
  return details?.limit !== undefined && details.limit < 1;
}

/** Longest wait before a reset that a coarser retry is still worth trying. */
const MAX_RETRY_WAIT_MS = 2000;

/**
 * Whether a 429 can clear within one call: not when the account's limit for
 * terrain tiles is below 1, nor when its window ends well after a short pause.
 */
export function rateLimitMayClear(
  error: TerrainTileError,
  now: number = Date.now()
): boolean {
  const details = error.details;
  if (allowsNoRequests(details)) return false;
  if (details?.reset !== undefined) {
    return details.reset * 1000 - now <= MAX_RETRY_WAIT_MS;
  }
  return true;
}

/**
 * The zoom to retry at after a 429: the most detailed one below `zoom` that
 * needs at most a quarter of the tiles, or the coarsest zoom. Undefined when
 * no coarser zoom needs fewer tiles.
 */
export function retryZoom(points: LngLat[], zoom: number): number | undefined {
  const tiles = tileKeys(points, zoom).length;
  if (tiles === 1) return undefined;
  const target = Math.max(1, Math.floor(tiles / 4));
  for (let z = zoom - 1; z > MIN_ZOOM; z--) {
    if (tileKeys(points, z).length <= target) return z;
  }
  return zoom > MIN_ZOOM && tileKeys(points, MIN_ZOOM).length < tiles
    ? MIN_ZOOM
    : undefined;
}

/**
 * elevationsAt, retried once at a coarser zoom when terrain tiles answer 429,
 * which needs fewer requests. Returns the zoom the heights were read at.
 */
export async function elevationsWithRetry(
  points: LngLat[],
  zoom: number,
  options: TerrainOptions
): Promise<{ heights: number[]; zoom: number }> {
  try {
    return { heights: await elevationsAt(points, zoom, options), zoom };
  } catch (error) {
    const coarser =
      error instanceof TerrainTileError &&
      error.status === 429 &&
      rateLimitMayClear(error)
        ? retryZoom(points, zoom)
        : undefined;
    if (coarser === undefined) throw error;
    const sleep =
      options.sleep ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    await sleep(RATE_LIMIT_RETRY_DELAY_MS);
    try {
      return {
        heights: await elevationsAt(points, coarser, options),
        zoom: coarser
      };
    } catch (retryError) {
      // Name the call's original size too: the retry alone reads like a small call.
      const first = error as TerrainTileError;
      if (
        retryError instanceof TerrainTileError &&
        retryError.tiles !== undefined &&
        first.tiles !== undefined &&
        first.zoom !== undefined
      ) {
        throw new TerrainTileError(
          retryError.status,
          retryError.statusText,
          retryError.tiles,
          retryError.zoom,
          { tiles: first.tiles, zoom: first.zoom },
          retryError.details
        );
      }
      throw retryError;
    }
  }
}

export class TerrainTileError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly tiles?: number,
    readonly zoom?: number,
    /** The first try's size, when this is the coarser retry's error. */
    readonly firstTry?: { tiles: number; zoom: number },
    /** Rate limit headers and body message of the refused response. */
    readonly details?: RefusalDetails
  ) {
    const count = (n: number, z?: number) =>
      `${n} tile${n === 1 ? '' : 's'} at zoom ${z}`;
    const retried = firstTry
      ? `, retried after a 429 on one of ${count(firstTry.tiles, firstTry.zoom)}`
      : '';
    const size =
      tiles === undefined ? '' : ` (one of ${count(tiles, zoom)}${retried})`;
    const limits = [
      details?.limit !== undefined ? `limit ${details.limit}` : undefined,
      details?.reset !== undefined
        ? `resets ${new Date(details.reset * 1000).toISOString()}`
        : undefined
    ].filter(Boolean);
    const why = [
      limits.length ? ` [${limits.join(', ')}]` : '',
      details?.message ? `: ${details.message}` : ''
    ].join('');
    super(
      `Terrain tile request failed: ${`${status} ${statusText}`.trim()}${size}${why}`
    );
  }
}

/**
 * Total climb and descent, ignoring swings under CLIMB_THRESHOLD_M so DEM
 * noise on flat ground doesn't add up to phantom hills.
 */
export function climbAndDescent(heights: number[]): {
  climb: number;
  descent: number;
} {
  let climb = 0;
  let descent = 0;
  let ref = heights[0];
  for (const h of heights) {
    if (h - ref >= CLIMB_THRESHOLD_M) {
      climb += h - ref;
      ref = h;
    } else if (ref - h >= CLIMB_THRESHOLD_M) {
      descent += ref - h;
      ref = h;
    }
  }
  return { climb, descent };
}
