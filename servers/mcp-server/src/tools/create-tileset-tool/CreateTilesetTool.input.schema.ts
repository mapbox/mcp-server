// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { RecipeInputSchema } from '../shared/tilesetRecipes.js';

export const CreateTilesetInputSchema = RecipeInputSchema.extend({
  tileset: z
    .string()
    .regex(
      /^[a-z0-9_-]{1,32}$/,
      'Use lowercase letters, digits, hyphens and underscores only.'
    )
    .describe("The new tileset's ID within the user's account."),
  name: z
    .string()
    .regex(/^[\w\-. ]{0,64}$/)
    .optional()
    .describe('A display name; defaults to the ID.'),
  description: z.string().max(500).optional(),
  visibility: z
    .enum(['private', 'public'])
    .default('private')
    .describe(
      "public lets anyone with a Mapbox token read the tiles, and so the datasources' features. Only make it public when the user asked."
    )
});

export type CreateTilesetInput = z.infer<typeof CreateTilesetInputSchema>;
