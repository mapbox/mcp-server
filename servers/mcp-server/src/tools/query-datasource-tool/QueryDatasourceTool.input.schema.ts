// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';
import { DATASOURCE_ID } from '../shared/datasources.js';

const geometry = z
  .record(z.string(), z.unknown())
  .describe(
    'A GeoJSON Point, LineString, Polygon, or Multi* geometry, or a Feature holding one, with ' +
      'coordinates as [longitude, latitude] and at most 10,000 positions.'
  );

const GeometryOperandSchema = z.object({ geometry });

const SpatialSchema = z
  .object({
    bbox: z
      .array(z.number())
      .length(4)
      .optional()
      .describe(
        'Features touching [west, south, east, north]. Use [-180, -90, 180, 90] for the whole datasource.'
      ),
    intersects: GeometryOperandSchema.optional().describe(
      'Features touching the geometry, boundaries included.'
    ),
    covers: GeometryOperandSchema.optional().describe(
      'Features that completely contain the geometry.'
    ),
    covered_by: GeometryOperandSchema.optional().describe(
      'Features completely inside the geometry.'
    ),
    within_distance: z
      .object({
        geometry,
        distance: z
          .number()
          .positive()
          .describe('At most 250 km in any unit: 155 mi, 820,000 ft.'),
        unit: z.enum(['m', 'km', 'ft', 'mi']).default('m')
      })
      .optional()
      .describe(
        'Features within distance of the geometry, closest first, each with _mbx.distance. The geometry ' +
          'must lie within 500 km of its center. Does not page.'
      )
  })
  .refine((spatial) => Object.values(spatial).filter(Boolean).length === 1, {
    message: 'Give exactly one spatial operator.'
  })
  .describe('Where to look: exactly one spatial operator.');

export const QueryDatasourceInputSchema = z.object({
  datasource: z
    .string()
    .regex(DATASOURCE_ID, 'Use letters, digits, hyphens and underscores only.')
    .describe('The datasource ID, from list_datasources_tool or the user.'),
  version: z
    .string()
    .regex(/^[0-9]{1,19}$/)
    .optional()
    .describe('A numeric version ID. Defaults to the current version.'),
  spatial: SpatialSchema,
  filter: z
    .array(z.unknown())
    .optional()
    .describe(
      'Which features to keep: a Mapbox expression over string, number, and boolean properties, built ' +
        'from get, literal, geometry-type, ==, !=, <, <=, >, >=, in, has, all, any, and !. Examples: ' +
        '["==", ["get", "category"], "park"]; ["in", ["get", "category"], ["literal", ["park", "cafe"]]]; ' +
        '["in", "coffee", ["get", "name"]] (text contains, ignoring case); ["has", "name"] (non-null). ' +
        'Use the exact property names from get_datasource_tool.'
    ),
  result: z
    .object({
      select: z
        .array(z.string())
        .optional()
        .describe('The properties to return. Defaults to all.'),
      geometry: z
        .enum(['full', 'bbox_center', 'none'])
        .optional()
        .describe(
          'With raw: full (default) returns stored geometries, bbox_center a point per feature, none no ' +
            'geometry. Without raw, only none changes anything: the summary uses bounding-box centers.'
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe('The most features to return, 1 to 1000. Defaults to 100.')
    })
    .optional()
    .describe('What to return.'),
  raw: z
    .boolean()
    .optional()
    .describe(
      'true to return the matching features as GeoJSON instead of a summary. Only for exact ' +
        "geometries or every feature's properties; capped at 100 KB. A continue token only works with the same raw value."
    ),
  continue: z
    .string()
    .optional()
    .describe(
      'The _mbx.continue token of the previous response, to get the next page. Send the query unchanged.'
    )
});

export type QueryDatasourceInput = z.infer<typeof QueryDatasourceInputSchema>;
