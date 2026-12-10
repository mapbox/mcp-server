// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { JobWaitSecondsSchema } from '../shared/tilesetJobs.js';
import { TilesetSchema } from '../shared/tilesets.js';

export const PublishTilesetInputSchema = z.object({
  tileset: TilesetSchema,
  quote_id: z
    .string()
    .regex(/^[0-9a-f]{64}(\.[A-Za-z0-9_-]+)?$/)
    .optional()
    .describe(
      'The quote_id of a quote the user agreed to. Leave it out to get a quote, which publishes nothing.'
    ),
  wait_seconds: JobWaitSecondsSchema
});

export type PublishTilesetInput = z.infer<typeof PublishTilesetInputSchema>;
