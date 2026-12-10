// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { TilesetSchema } from '../shared/tilesets.js';

export const DeleteTilesetInputSchema = z.object({ tileset: TilesetSchema });

export type DeleteTilesetInput = z.infer<typeof DeleteTilesetInputSchema>;
