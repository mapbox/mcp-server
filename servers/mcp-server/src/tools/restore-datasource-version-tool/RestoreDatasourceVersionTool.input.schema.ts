// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';
import { DATASOURCE_ID } from '../shared/datasources.js';

export const RestoreDatasourceVersionInputSchema = z.object({
  datasource: z
    .string()
    .regex(DATASOURCE_ID, 'Use letters, digits, hyphens and underscores only.')
    .describe('The datasource ID.'),
  version: z
    .string()
    .regex(/^[1-9]\d{0,18}$/, 'A version is a numeric id.')
    .describe(
      "The version to restore: one the user named, or one an earlier result reported, such as an upload's " +
        'previous_version.'
    )
});

export type RestoreDatasourceVersionInput = z.infer<
  typeof RestoreDatasourceVersionInputSchema
>;
