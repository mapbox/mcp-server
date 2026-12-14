// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';
import { DATASOURCE_ID } from '../shared/datasources.js';
import { WaitSecondsSchema } from '../shared/datasourceUploads.js';

const FeatureSchema = z
  .object({
    type: z.literal('Feature'),
    geometry: z.record(z.string(), z.unknown()).nullable(),
    properties: z.record(z.string(), z.unknown()).nullable().optional()
  })
  .passthrough();

export const UploadDatasourceInputSchema = z.object({
  datasource: z
    .string()
    .regex(DATASOURCE_ID, 'Use letters, digits, hyphens and underscores only.')
    .describe(
      "The datasource ID. For mode 'create', a new ID of up to 64 letters, digits, hyphens and underscores."
    ),
  mode: z
    .enum(['create', 'append', 'overwrite'])
    .describe(
      "'create' makes a new datasource and fails if the ID is taken. 'append' adds features to an existing datasource. " +
        "'overwrite' replaces all of an existing datasource's features: use it only when the user asked to replace them."
    ),
  geojson: z
    .object({
      type: z.literal('FeatureCollection'),
      features: z.array(FeatureSchema).min(1)
    })
    .passthrough()
    .optional()
    .describe(
      'The data as a GeoJSON FeatureCollection. It is sent within this tool call, so use it for data you have or ' +
        'made in this conversation, not to retype a large file. Give this or file_path.'
    ),
  file_path: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Absolute path to a file on the computer this server runs on: GeoJSON, line-delimited GeoJSON, gzip-compressed ' +
        'GeoJSON, KML, GPX, FlatGeobuf or another common geospatial format, up to 300 MB. Only works when the server ' +
        'runs locally on its own access token. Give this or geojson.'
    ),
  display_name: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe(
      "A readable name for the new datasource. Only for mode 'create'."
    ),
  wait_seconds: WaitSecondsSchema
});

export type UploadDatasourceInput = z.infer<typeof UploadDatasourceInputSchema>;
