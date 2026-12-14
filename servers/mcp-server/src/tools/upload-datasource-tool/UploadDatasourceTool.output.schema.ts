// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { UploadStatusSchema } from '../shared/datasourceUploads.js';

export const UploadDatasourceOutputSchema = UploadStatusSchema.extend({
  created: z.boolean().describe('Whether this call created the datasource')
});

export type UploadDatasourceOutput = z.infer<
  typeof UploadDatasourceOutputSchema
>;
