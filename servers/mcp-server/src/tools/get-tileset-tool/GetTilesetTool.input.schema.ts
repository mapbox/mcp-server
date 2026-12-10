// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { TilesetSchema } from '../shared/tilesets.js';

export const GetTilesetInputSchema = z.object({ tileset: TilesetSchema });

export type GetTilesetInput = z.infer<typeof GetTilesetInputSchema>;
