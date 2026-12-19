// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

/**
 * Input schema for `render_map_tool` — a `MapAppPayload` describing what to
 * draw. The LLM either passes through the `mapboxRender` field returned by any
 * Mapbox geo tool, or composes a payload from raw GeoJSON.
 *
 * Mirrors the runtime `MapAppPayload` type (src/utils/mapAppPayload.ts) but
 * declared as a Zod schema for input validation. The two MUST stay in sync.
 */

const layerSchema = z
  .object({
    id: z.string().describe('Unique layer/source id within the payload'),
    type: z
      .enum(['fill', 'line', 'circle', 'symbol'])
      .describe('Mapbox GL layer type'),
    data: z
      .unknown()
      .optional()
      .describe(
        'GeoJSON Feature or FeatureCollection. Geometry must be one of: Point, LineString, Polygon, MultiPolygon. Coordinates are [longitude, latitude] order. Give this or tileset.'
      ),
    tileset: z
      .string()
      .regex(/^[a-zA-Z0-9-]{1,32}\.[a-zA-Z0-9_-]{1,32}$/)
      .optional()
      .describe(
        "A published vector tileset to draw instead of data, as account.id, such as one of the user's tilesets. Needs sourceLayer."
      ),
    sourceLayer: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/)
      .optional()
      .describe(
        'Layer name in the published tileset. If get_tileset_tool is available, use its recipe to look up names only when unpublished_changes is false.'
      ),
    filter: z
      .array(z.unknown())
      .optional()
      .describe(
        'Mapbox Style Spec filter expression, e.g. ["==", ["get", "kind"], "park"]'
      ),
    paint: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Mapbox Style Spec paint object passed through to addLayer (e.g. { "line-color": "#3b82f6", "line-width": 5 })'
      ),
    layout: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Mapbox Style Spec layout object (e.g. { "line-join": "round", "line-cap": "round" })'
      ),
    slot: z
      .enum(['bottom', 'middle', 'top'])
      .optional()
      .describe(
        'Placement relative to the base map\'s own layers. "bottom": below all basemap layers. "middle": above land/water but below roads, buildings, and labels — the usual choice for data-viz layers (isochrones, choropleths). "top": above all basemap layers except labels — the usual choice for routes and highlighted features. Omit to render above everything, including labels (prior default behavior).'
      )
  })
  .refine(
    (layer) => (layer.tileset ? layer.data === undefined : layer.data != null),
    { message: 'Give GeoJSON data or a tileset. Omit data for tileset layers.' }
  )
  .refine((layer) => !layer.tileset || !!layer.sourceLayer, {
    message: 'A tileset layer needs sourceLayer.'
  });

const markerSchema = z.object({
  coordinates: z
    .array(z.number())
    .min(2)
    .max(2)
    .describe('[longitude, latitude]'),
  style: z
    .enum(['pin', 'numbered', 'start', 'end'])
    .optional()
    .describe(
      'Visual style. "pin" is the default Mapbox marker. "numbered" is a circular badge containing `label`. "start"/"end" are green/red badges for route endpoints.'
    ),
  label: z
    .string()
    .optional()
    .describe('Required when style="numbered" (e.g. visit order "1", "2", …)'),
  color: z
    .string()
    .optional()
    .describe('Optional CSS color override (defaults are style-derived)'),
  popup: z.string().optional().describe('Popup text shown on marker click'),
  id: z
    .string()
    .optional()
    .describe(
      'A Mapbox POI\'s mapbox_id — e.g. the "Mapbox ID" field printed by category_search_tool/search_and_geocode_tool. Set this on a hand-composed POI marker to get the same auto-enriching results carousel card (popularity score, photo and today\'s hours when available, via one batched Place Details lookup) that a payload_refs-based search result gets automatically. Leave `style` and `label` unset for such a place: it is drawn as a white pin with an icon for its category, like search results. Set `style: "numbered"` with a `label` only when the number means something, such as a visit order. Omit `id` for non-POI markers (route endpoints, waypoints, etc.).'
    ),
  name: z
    .string()
    .optional()
    .describe(
      'Display name for the results carousel card (and under its pin when selected). Only used when `id` is also set; falls back to "Result N" if omitted.'
    ),
  category: z
    .string()
    .optional()
    .describe(
      'Category shown on the results carousel card (e.g. "Coffee Shop"), also used to pick the pin\'s icon. Only used when `id` is also set.'
    ),
  distanceMeters: z
    .number()
    .optional()
    .describe(
      'Distance in meters, shown on the results carousel card. Only used when `id` is also set.'
    )
});

const legendEntrySchema = z.object({
  label: z.string(),
  color: z.string().describe('CSS color of the swatch'),
  opacity: z.number().min(0).max(1).optional()
});

const cameraSchema = z.object({
  center: z.array(z.number()).min(2).max(2).optional(),
  zoom: z.number().optional(),
  bounds: z
    .array(z.array(z.number()).min(2).max(2))
    .min(2)
    .max(2)
    .optional()
    .describe(
      '[[minLng, minLat], [maxLng, maxLat]]. If set, takes precedence over center/zoom and auto-fit.'
    )
});

const baseMapConfigSchema = z
  .object({
    theme: z
      .enum(['default', 'faded', 'monochrome', 'custom'])
      .optional()
      .describe('Overall color treatment of the base map.'),
    lightPreset: z
      .enum(['day', 'dawn', 'dusk', 'night'])
      .optional()
      .describe('Lighting/shadow preset.'),
    colorWater: z.string().optional().describe('CSS color override for water.'),
    colorLand: z.string().optional().describe('CSS color override for land.'),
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
  .passthrough()
  .describe(
    'Restyles the Standard base map itself via Mapbox\'s config-property system (map.setConfigProperty) — e.g. { "colorWater": "#ff0000" } to turn the water red, or { "lightPreset": "night" } for night lighting. Only the currently-documented Standard properties are typed above; unrecognized keys still pass through in case Mapbox ships new ones. Has no effect if the base style isn\'t Standard.'
  );

export const RenderMapInputSchema = z.object({
  /**
   * Preferred way to pass data from another Mapbox tool. Every geo tool
   * stashes its map payload server-side and returns a short ref in
   * `structuredContent.mapboxRender.ref` — pass that ref (or several, to merge
   * multiple datasets onto one map) here. Avoids streaming thousands of
   * coordinate pairs back through the model.
   */
  payload_refs: z
    .array(z.string())
    .optional()
    .describe(
      'Array of map-payload URIs returned by other Mapbox tools in their structuredContent.mapboxRender.ref field. Pass one ref to render a single tool result; pass multiple to merge several datasets onto one map (e.g. an isochrone + a route).'
    ),
  summary: z
    .string()
    .optional()
    .describe(
      'Short header chip shown in the top-left of the map (e.g. "Route: 12.4 mi, 23 min"). Overrides any summary in payload_refs.'
    ),
  layers: z
    .array(layerSchema)
    .optional()
    .describe(
      'Inline layers to add to the map: raw GeoJSON, or a layer of a published tileset. For other tool results, pass payload_refs instead.'
    ),
  markers: z
    .array(markerSchema)
    .optional()
    .describe(
      "Inline point markers (start/end, numbered visits, POI pins, etc.). Use only for hand-composed payloads. For POI markers, set `id` to the place's mapbox_id to get an auto-enriching results carousel card (see markerSchema's `id` field) instead of just a pin."
    ),
  legend: z
    .array(legendEntrySchema)
    .optional()
    .describe('Inline legend rows. Use only for hand-composed payloads.'),
  camera: cameraSchema
    .optional()
    .describe(
      'Initial camera position. If omitted, the map auto-fits to the union of all data.'
    ),
  baseMapConfig: baseMapConfigSchema.optional(),
  baseStyle: z
    .enum(['standard', 'standard-satellite'])
    .optional()
    .describe(
      'Which Mapbox-owned base style to load; defaults to "standard". "standard-satellite" is the same Standard style family rendered over global satellite imagery instead of a vector basemap — same config-property system and bottom/middle/top slots apply, but it has no theme and no flat-color overrides like colorWater/colorBuildings (there\'s no vector surface to recolor). See https://docs.mapbox.com/map-styles/reference/standard-satellite/ for its supported baseMapConfig properties.'
    ),
  showTraffic: z
    .boolean()
    .optional()
    .describe(
      'Show live traffic congestion (light/moderate/heavy/severe) on every road in view, from Mapbox Traffic. Use when the user asks to see traffic or congestion in an area. Works on both base styles. Left out, the map keeps whatever the user picked with its Traffic button.'
    )
});

export type RenderMapInput = z.infer<typeof RenderMapInputSchema>;
