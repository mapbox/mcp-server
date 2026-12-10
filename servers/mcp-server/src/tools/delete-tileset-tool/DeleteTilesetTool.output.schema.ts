// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const DeleteTilesetOutputSchema = z.object({
  deleted: z.string().describe('The deleted tileset, account.id')
});
