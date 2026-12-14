// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

const NumericStatsSchema = z.object({
  min: z.number(),
  max: z.number(),
  mean: z.number(),
  count: z.number().describe('Returned features with a value')
});

const ValueCountSchema = z.object({ value: z.unknown(), count: z.number() });

const QueryPageSchema = z.object({
  _mbx: z
    .object({
      complete: z
        .boolean()
        .describe('false when more features may match than were returned'),
      continue: z
        .string()
        .optional()
        .describe('Send as `continue`, with the same query, for the next page'),
      version: z.string().describe('The datasource version queried'),
      distance_cutoff: z
        .number()
        .optional()
        .describe(
          'In an incomplete within_distance result, the distance up to which matches are complete'
        )
    })
    .passthrough(),
  returned: z
    .number()
    .optional()
    .describe('Features returned on this page (summary only)'),
  numeric_stats: z
    .record(z.string(), NumericStatsSchema)
    .optional()
    .describe(
      'Per numeric property, over the returned features (summary only)'
    ),
  value_counts: z
    .record(z.string(), z.array(ValueCountSchema))
    .optional()
    .describe(
      'Per property with few distinct values, the most common over the returned features (summary only)'
    ),
  values_cut: z
    .boolean()
    .optional()
    .describe('Some sample values were cut to 200 characters (summary only)'),
  stats_truncated: z
    .boolean()
    .optional()
    .describe('Some properties were left out of the stats to keep them short'),
  sample: z
    .array(z.record(z.string(), z.unknown()))
    .optional()
    .describe(
      'Up to 50 returned features: id, lnglat (an approximate [longitude, latitude], the bounding-box center) and properties, long values cut (summary only)'
    ),
  type: z.literal('FeatureCollection').optional().describe('raw only'),
  features: z
    .array(
      z
        .object({
          type: z.literal('Feature'),
          id: z.string(),
          geometry: z.unknown(),
          properties: z.record(z.string(), z.unknown()),
          _mbx: z
            .object({
              distance: z.number(),
              distance_unit: z.enum(['m', 'km', 'ft', 'mi'])
            })
            .passthrough()
            .optional()
            .describe('In a within_distance result, how far the feature is')
        })
        .passthrough()
    )
    .optional()
    .describe('The matching features as GeoJSON (raw only)')
});

// Extra keys pass, so a strict client accepts a field the API adds later.
export const QueryDatasourceOutputSchema = QueryPageSchema.passthrough();

export type QueryDatasourceOutput = z.infer<typeof QueryPageSchema>;
