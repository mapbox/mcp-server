// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const DeleteTilesetOutputSchema = z.object({
  tileset: z.string().describe('The tileset, account.id'),
  deleted: z
    .boolean()
    .describe('False when the user turned the delete down in the app')
});
