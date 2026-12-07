// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';

export const GetDatasourceInputSchema = z.object({
  datasource: z
    .string()
    .min(1)
    .describe('The datasource ID, from list_datasources_tool or the user.'),
  version: z
    .string()
    .regex(/^[0-9]{1,19}$/)
    .optional()
    .describe('A numeric version ID. Defaults to the current version.')
});

export type GetDatasourceInput = z.infer<typeof GetDatasourceInputSchema>;
