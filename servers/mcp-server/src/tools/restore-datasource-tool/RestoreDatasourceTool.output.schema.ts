// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';

export const RestoreDatasourceOutputSchema = z.object({
  datasource: z.string(),
  version: z.string().describe('The version the datasource now serves'),
  replaced_version: z
    .string()
    .describe('The version it served before; restore it to reverse this')
});

export type RestoreDatasourceOutput = z.infer<
  typeof RestoreDatasourceOutputSchema
>;
