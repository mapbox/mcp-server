// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { JobWaitSecondsSchema } from '../shared/tilesetJobs.js';
import { TilesetSchema } from '../shared/tilesets.js';

export const QuoteIdSchema = z
  .string()
  .regex(/^[0-9a-f]{64}(\.[A-Za-z0-9_-]+)?$/);

export const PublishTilesetInputSchema = z.object({
  tileset: TilesetSchema,
  quote_id: QuoteIdSchema.optional().describe(
    'Omit to request a quote. In-app approval can start the publish in this call. Pass the quote_id only after the user approves in chat.'
  ),
  wait_seconds: JobWaitSecondsSchema
});

export type PublishTilesetInput = z.infer<typeof PublishTilesetInputSchema>;
