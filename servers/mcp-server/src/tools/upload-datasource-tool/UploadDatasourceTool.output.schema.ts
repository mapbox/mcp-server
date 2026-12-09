// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { UploadStatusSchema } from '../shared/datasourceUploads.js';

export const UploadDatasourceOutputSchema = UploadStatusSchema.extend({
  created: z.boolean().describe('Whether this call created the datasource'),
  previous_version: z
    .string()
    .optional()
    .describe(
      'The version the datasource served before this upload; restore it to undo the upload once it completes'
    )
});

export type UploadDatasourceOutput = z.infer<
  typeof UploadDatasourceOutputSchema
>;
