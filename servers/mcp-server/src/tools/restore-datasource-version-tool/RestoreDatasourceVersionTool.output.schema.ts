// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';

export const RestoreDatasourceVersionOutputSchema = z.object({
  datasource: z.string(),
  version: z.string().describe('The version the datasource now serves'),
  replaced_version: z
    .string()
    .describe('The version it served before; restore it to reverse this')
});

export type RestoreDatasourceVersionOutput = z.infer<
  typeof RestoreDatasourceVersionOutputSchema
>;
