// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { z } from 'zod';
import { UploadStatusSchema } from '../shared/datasourceUploads.js';

export const GetDatasourceUploadOutputSchema = UploadStatusSchema;

export type GetDatasourceUploadOutput = z.infer<
  typeof GetDatasourceUploadOutputSchema
>;
