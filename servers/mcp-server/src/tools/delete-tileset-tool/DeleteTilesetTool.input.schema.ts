// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { TilesetSchema } from '../shared/tilesets.js';

export const DeleteTilesetInputSchema = z.object({
  tileset: TilesetSchema,
  confirmation_id: z
    .string()
    .min(1)
    .optional()
    .describe('Pass back only after the user confirms deleting this tileset')
});

export type DeleteTilesetInput = z.infer<typeof DeleteTilesetInputSchema>;
