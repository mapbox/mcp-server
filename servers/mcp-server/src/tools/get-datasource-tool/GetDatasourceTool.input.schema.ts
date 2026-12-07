// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';
import { DATASOURCE_ID } from '../shared/datasources.js';

export const GetDatasourceInputSchema = z.object({
  datasource: z
    .string()
    .regex(DATASOURCE_ID, 'Use letters, digits, hyphens and underscores only.')
    .describe('The datasource ID, from list_datasources_tool or the user.'),
  version: z
    .string()
    .regex(/^[0-9]{1,19}$/)
    .optional()
    .describe('A numeric version ID. Defaults to the current version.')
});

export type GetDatasourceInput = z.infer<typeof GetDatasourceInputSchema>;
