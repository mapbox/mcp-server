// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';
import { DATASOURCE_ID } from '../shared/datasources.js';

export const RestoreDatasourceInputSchema = z.object({
  datasource: z
    .string()
    .regex(DATASOURCE_ID, 'Use letters, digits, hyphens and underscores only.')
    .describe('The datasource ID.'),
  version: z
    .string()
    .regex(/^[1-9]\d{0,18}$/, 'A version is a numeric id.')
    .optional()
    .describe(
      'The version to restore. Omit it to undo the latest change. Give it only when the user named it or an ' +
        'earlier result reported it.'
    )
});

export type RestoreDatasourceInput = z.infer<
  typeof RestoreDatasourceInputSchema
>;
