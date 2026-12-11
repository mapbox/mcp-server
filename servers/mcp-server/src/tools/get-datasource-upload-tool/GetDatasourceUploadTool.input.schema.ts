// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';
import { DATASOURCE_ID } from '../shared/datasources.js';
import { UPLOAD_ID, WaitSecondsSchema } from '../shared/datasourceUploads.js';

export const GetDatasourceUploadInputSchema = z.object({
  datasource: z
    .string()
    .regex(DATASOURCE_ID, 'Use letters, digits, hyphens and underscores only.')
    .describe('The datasource the upload went to.'),
  upload_id: z
    .string()
    .regex(UPLOAD_ID, 'Use the upload_id that upload_datasource_tool returned.')
    .describe('The upload_id that upload_datasource_tool returned.'),
  wait_seconds: WaitSecondsSchema
});

export type GetDatasourceUploadInput = z.infer<
  typeof GetDatasourceUploadInputSchema
>;
