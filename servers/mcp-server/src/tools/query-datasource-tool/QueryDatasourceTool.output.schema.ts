// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const QueryDatasourceOutputSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(
    z.object({
      type: z.literal('Feature'),
      id: z.string(),
      geometry: z.unknown(),
      properties: z.record(z.string(), z.unknown())
    })
  ),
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
      distance_cutoff: z.number().optional()
    })
    .passthrough()
});

export type QueryDatasourceOutput = z.infer<typeof QueryDatasourceOutputSchema>;
