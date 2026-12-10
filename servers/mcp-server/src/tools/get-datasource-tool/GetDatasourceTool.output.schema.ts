// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const FieldSchema = z.object({
  name: z.string().describe('The property name, as used in filters and select'),
  type: z.string().describe('The property type, such as string or double'),
  filterable: z
    .boolean()
    .describe(
      'Whether a query filter can use it: false for lists and untyped properties'
    ),
  null_count: z
    .number()
    .optional()
    .describe('Features without a value, when known'),
  min: z.unknown().optional().describe('Smallest value, for numbers'),
  max: z.unknown().optional().describe('Largest value, for numbers'),
  values: z
    .array(z.object({ value: z.unknown(), count: z.number() }))
    .optional()
    .describe('The most common values, most common first'),
  values_truncated: z
    .boolean()
    .optional()
    .describe('Whether other values occur besides those listed')
});

export const GetDatasourceOutputSchema = z.object({
  id: z.string(),
  display_name: z.string().nullable(),
  version: z.string().describe('The version described'),
  feature_count: z.number().nullable().describe('Null when unknown'),
  bbox: z
    .array(z.number())
    .optional()
    .describe('[west, south, east, north] of all features'),
  geometry_types: z
    .record(z.string(), z.number())
    .optional()
    .describe('Feature count per geometry type, when known'),
  fields: z.array(FieldSchema)
});

export type Field = z.infer<typeof FieldSchema>;
export type GetDatasourceOutput = z.infer<typeof GetDatasourceOutputSchema>;
