// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

/**
 * Payload format for the generic Mapbox MCP App (`ui://mapbox/map-app/...`).
 *
 * Tools that want to render their result on a live Mapbox GL JS map produce
 * a `MapAppPayload` and attach it to the tool result at `_meta.ui.payload`.
 * The shared iframe template reads it and translates each entry into
 * `map.addSource`/`map.addLayer`/`new mapboxgl.Marker` calls.
 *
 * The payload is intentionally a thin pass-through to Mapbox Style spec
 * `paint` and `layout` objects rather than its own DSL — the iframe just
 * forwards them to GL JS. That keeps the spec surface small and avoids
 * reinventing a chunk of the style spec over postMessage.
 */

export type Geometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };

export type Feature = {
  type: 'Feature';
  geometry: Geometry;
  properties?: Record<string, unknown>;
};

export type FeatureCollection = {
  type: 'FeatureCollection';
  features: Feature[];
};

interface MapAppLayerBase {
  /** Unique within the payload; the layer id, and an inline layer's source id. */
  id: string;
  type: 'fill' | 'line' | 'circle' | 'symbol';
  /** Mapbox Style spec paint object, passed through to addLayer. */
  paint?: Record<string, unknown>;
  /** Mapbox Style spec layout object, passed through to addLayer. */
  layout?: Record<string, unknown>;
  /** Mapbox Style spec filter expression, passed through to addLayer. */
  filter?: unknown[];
  /**
   * Where to place this layer relative to the Standard base style's own
   * layers ('bottom' | 'middle' | 'top'). Omit to keep the current
   * behavior: the layer renders above everything, including labels.
   */
  slot?: 'bottom' | 'middle' | 'top';
}

/** Inline GeoJSON, or one source layer of a published vector tileset. */
export type MapAppLayer = MapAppLayerBase &
  (
    | { data: Feature | FeatureCollection; tileset?: never }
    | { tileset: string; sourceLayer: string; data?: never }
  );

/**
 * Standard base-style config properties (`map.setConfigProperty('basemap',
 * key, value)`), for restyling the base map itself rather than adding new
 * layers on top of it. Only the currently-documented properties are typed;
 * `.passthrough()` on the Zod schema below lets a Standard property Mapbox
 * ships later flow through without a schema change here. Has no effect if
 * the underlying base style isn't Standard.
 */
export interface MapAppBaseMapConfig {
  theme?: 'default' | 'faded' | 'monochrome' | 'custom';
  lightPreset?: 'day' | 'dawn' | 'dusk' | 'night';
  colorWater?: string;
  colorLand?: string;
  colorGreenspace?: string;
  colorMotorways?: string;
  colorTrunks?: string;
  colorRoads?: string;
  colorBuildings?: string;
  colorAdminBoundaries?: string;
  colorCommercial?: string;
  colorEducation?: string;
  colorMedical?: string;
  colorIndustrial?: string;
  colorPlaceLabels?: string;
  colorRoadLabels?: string;
  colorPointOfInterestLabels?: string;
  showPointOfInterestLabels?: boolean;
  showTransitLabels?: boolean;
  showPlaceLabels?: boolean;
  showRoadLabels?: boolean;
  showAdminBoundaries?: boolean;
  showIndoor?: boolean;
  showIndoorLabels?: boolean;
  showLandmarkIconLabels?: boolean;
  show3dObjects?: boolean;
  show3dTrees?: boolean;
  show3dFacades?: boolean;
  densityPointOfInterestLabels?: number;
}

/**
 * Which Mapbox-owned base style to load. Both are part of the Standard
 * family (same config-property system and `bottom`/`middle`/`top` slots,
 * per https://docs.mapbox.com/map-styles/reference/), so `baseMapConfig`
 * and `slot` work under either — `standard-satellite` just doesn't support
 * every Standard property (no `theme`, no flat-color overrides like
 * `colorWater`/`colorBuildings`, since imagery replaces those surfaces).
 * Defaults to `standard` when omitted.
 */
export type MapAppBaseStyle = 'standard' | 'standard-satellite';

export interface MapAppMarker {
  coordinates: [number, number];
  /**
   * Visual style:
   *   - `pin`: default Mapbox marker
   *   - `numbered`: circular badge containing `label` (e.g. visit order)
   *   - `start`/`end`: green/red circular badge (route endpoints)
   */
  style?: 'pin' | 'numbered' | 'start' | 'end';
  /** Required when style === 'numbered'. */
  label?: string;
  /** Optional CSS color override; defaults are style-derived. */
  color?: string;
  /** Popup text (optional). */
  popup?: string;
  /**
   * A Mapbox POI's `mapbox_id` (e.g. the "Mapbox ID" field printed by
   * category_search_tool/search_and_geocode_tool's text output, or a
   * self-fetched search result's own id). Setting this gets the marker a
   * card in the map's results carousel, which the iframe then enriches
   * with a popularity score and photo via a batched Place Details lookup
   * (see mapAppHtml.ts's maybeShowSidePanel/fetchPlaceDetailsBatch) — the
   * same card search/category-search results already get automatically,
   * now also available for hand-composed markers. With no `style`/`label`
   * of its own, such a marker is drawn as a white place pin with a Maki
   * icon picked from `category` (self-fetched search results use the
   * Maki name Search Box gives each result).
   */
  id?: string;
  /** Display name for the results carousel card. Only used when `id` is also set; falls back to "Result N" if omitted. */
  name?: string;
  /** Category shown in the results carousel card (e.g. "Coffee Shop"), also used to pick the pin's icon. Only used when `id` is also set. */
  category?: string;
  /** Distance in meters, shown in the results carousel card. Only used when `id` is also set. */
  distanceMeters?: number;
}

export interface MapAppLegendEntry {
  label: string;
  color: string;
  opacity?: number;
}

export interface MapAppCamera {
  center?: [number, number];
  zoom?: number;
  /** If set, takes precedence over center/zoom and over auto-fit. */
  bounds?: [[number, number], [number, number]];
}

/**
 * For responses >50KB where the geometry is offloaded to a temp resource:
 * the iframe will fetch this URI via `resources/read` (host bridge) and
 * merge the returned GeoJSON into the named layer.
 */
export interface MapAppDeferredLayer {
  resourceUri: string;
  layerId: string;
}

/**
 * A layer the iframe must fetch and build *itself*, directly from the
 * Mapbox API using its own public token — rather than server-computed
 * geometry passed through a ref. Used by tools whose geometry is a single
 * Mapbox API call away from the tool's own input params (e.g. directions,
 * isochrone, map matching, search, category search, trip optimization),
 * so the map preview never depends on server-side storage that a process
 * restart or a conversation rehydration could invalidate. See
 * `src/utils/selfFetchRef.ts` and the `selffetch` handling in
 * `mapAppHtml.ts`.
 */
export interface MapAppSelfFetch {
  tool:
    | 'directions'
    | 'isochrone'
    | 'map_matching'
    | 'search'
    | 'category_search'
    | 'optimization'
    | 'ground_location';
  params: Record<string, unknown>;
}

export interface MapAppPayload {
  /** Short header chip shown in the top-left of the iframe. */
  summary?: string;
  /** Layers to add to the map (in order). */
  layers: MapAppLayer[];
  markers?: MapAppMarker[];
  /** Bottom-left legend rows (color swatch + label). */
  legend?: MapAppLegendEntry[];
  /** Optional initial camera; otherwise auto-fits to the union of all data. */
  camera?: MapAppCamera;
  /** Optional fetch-on-render hook for large geometries. */
  defer?: MapAppDeferredLayer;
  /** Layers the iframe fetches and builds itself, post-initial-render. */
  selfFetch?: MapAppSelfFetch[];
  /** Restyles the Standard base map itself (colors, theme, lightPreset, label visibility). */
  baseMapConfig?: MapAppBaseMapConfig;
  /** Which Mapbox-owned base style to load; defaults to `standard`. */
  baseStyle?: MapAppBaseStyle;
  /**
   * Live traffic congestion over the base map. Left out, the map keeps
   * whatever the user picked with its Traffic button.
   */
  showTraffic?: boolean;
}

// Zod mirror of MapAppPayload, kept loose on paint/layout/geometry internals
// (those are already validated by construction in the payload builders) -
// this exists so `render_map_tool` can declare the inline payload shape on
// its output schema without a strict validator stripping it. See
// RenderMapTool.output.schema.ts for why the inline copy matters.
const GeometrySchema = z.object({
  type: z.enum(['Point', 'LineString', 'Polygon', 'MultiPolygon']),
  coordinates: z.unknown()
});

const FeatureSchema = z.object({
  type: z.literal('Feature'),
  geometry: GeometrySchema,
  properties: z.record(z.string(), z.unknown()).optional()
});

const FeatureCollectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(FeatureSchema)
});

const MapAppLayerSchema = z.object({
  id: z.string(),
  type: z.enum(['fill', 'line', 'circle', 'symbol']),
  data: z.union([FeatureSchema, FeatureCollectionSchema]).optional(),
  tileset: z.string().optional(),
  sourceLayer: z.string().optional(),
  filter: z.array(z.unknown()).optional(),
  paint: z.record(z.string(), z.unknown()).optional(),
  layout: z.record(z.string(), z.unknown()).optional(),
  slot: z.enum(['bottom', 'middle', 'top']).optional()
});

const MapAppBaseMapConfigSchema = z
  .object({
    theme: z.enum(['default', 'faded', 'monochrome', 'custom']).optional(),
    lightPreset: z.enum(['day', 'dawn', 'dusk', 'night']).optional(),
    colorWater: z.string().optional(),
    colorLand: z.string().optional(),
    colorGreenspace: z.string().optional(),
    colorMotorways: z.string().optional(),
    colorTrunks: z.string().optional(),
    colorRoads: z.string().optional(),
    colorBuildings: z.string().optional(),
    colorAdminBoundaries: z.string().optional(),
    colorCommercial: z.string().optional(),
    colorEducation: z.string().optional(),
    colorMedical: z.string().optional(),
    colorIndustrial: z.string().optional(),
    colorPlaceLabels: z.string().optional(),
    colorRoadLabels: z.string().optional(),
    colorPointOfInterestLabels: z.string().optional(),
    showPointOfInterestLabels: z.boolean().optional(),
    showTransitLabels: z.boolean().optional(),
    showPlaceLabels: z.boolean().optional(),
    showRoadLabels: z.boolean().optional(),
    showAdminBoundaries: z.boolean().optional(),
    showIndoor: z.boolean().optional(),
    showIndoorLabels: z.boolean().optional(),
    showLandmarkIconLabels: z.boolean().optional(),
    show3dObjects: z.boolean().optional(),
    show3dTrees: z.boolean().optional(),
    show3dFacades: z.boolean().optional(),
    densityPointOfInterestLabels: z.number().optional()
  })
  .passthrough();

const MapAppMarkerSchema = z.object({
  coordinates: z.tuple([z.number(), z.number()]),
  style: z.enum(['pin', 'numbered', 'start', 'end']).optional(),
  label: z.string().optional(),
  color: z.string().optional(),
  popup: z.string().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  category: z.string().optional(),
  distanceMeters: z.number().optional()
});

const MapAppLegendEntrySchema = z.object({
  label: z.string(),
  color: z.string(),
  opacity: z.number().optional()
});

const MapAppCameraSchema = z.object({
  center: z.tuple([z.number(), z.number()]).optional(),
  zoom: z.number().optional(),
  bounds: z
    .tuple([
      z.tuple([z.number(), z.number()]),
      z.tuple([z.number(), z.number()])
    ])
    .optional()
});

const MapAppSelfFetchSchema = z.object({
  tool: z.enum([
    'directions',
    'isochrone',
    'map_matching',
    'search',
    'category_search',
    'optimization',
    'ground_location'
  ]),
  params: z.record(z.string(), z.unknown())
});

export const MapAppPayloadSchema = z.object({
  summary: z.string().optional(),
  layers: z.array(MapAppLayerSchema),
  markers: z.array(MapAppMarkerSchema).optional(),
  legend: z.array(MapAppLegendEntrySchema).optional(),
  camera: MapAppCameraSchema.optional(),
  selfFetch: z.array(MapAppSelfFetchSchema).optional(),
  baseMapConfig: MapAppBaseMapConfigSchema.optional(),
  baseStyle: z.enum(['standard', 'standard-satellite']).optional(),
  showTraffic: z.boolean().optional()
});

/**
 * Decode a Mapbox polyline string (precision 5 by default) to a GeoJSON
 * LineString. Used tool-side so the iframe never has to do this — the
 * generic renderer only ever sees GeoJSON.
 *
 * Returns null if the decoded coordinates fall outside lng/lat bounds,
 * which can happen if the precision is wrong (the Directions API can emit
 * polyline6 when `geometries=polyline6`). Callers should try precision 6
 * as a fallback.
 */
export function decodePolyline(
  str: string,
  precision = 5
): [number, number][] | null {
  if (!str || typeof str !== 'string') return null;
  const factor = Math.pow(10, precision);
  const coords: [number, number][] = [];
  let lat = 0;
  let lng = 0;
  let i = 0;
  while (i < str.length) {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && i < str.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && i < str.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    const lngOut = lng / factor;
    const latOut = lat / factor;
    if (lngOut < -180 || lngOut > 180 || latOut < -90 || latOut > 90) {
      return null;
    }
    coords.push([lngOut, latOut]);
  }
  return coords;
}

/**
 * Convenience: decode polyline with precision-5 then precision-6 fallback.
 * If both produce out-of-range coordinates, returns null and the caller
 * should skip emitting a map-app payload (the geometry can't be drawn).
 */
export function decodePolylineWithFallback(
  str: string
): [number, number][] | null {
  return decodePolyline(str, 5) ?? decodePolyline(str, 6);
}
