// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const DeleteTilesetOutputSchema = z.object({
  tileset: z.string().describe('The tileset, account.id'),
  deleted: z.boolean().describe('True only when the tileset was deleted'),
  confirmation_id: z
    .string()
    .optional()
    .describe('Single-use ID returned when the app cannot ask for confirmation')
});
