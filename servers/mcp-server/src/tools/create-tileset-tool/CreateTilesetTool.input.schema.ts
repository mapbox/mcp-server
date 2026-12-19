// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { RecipeInputSchema } from '../shared/tilesetRecipes.js';

const DISPLAY_NAME_RULE =
  'Use up to 64 characters for the display name. Allowed characters are A-Z, a-z, 0-9, spaces, hyphens, underscores and periods.';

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
    .regex(/^[\w\-. ]{0,64}$/, DISPLAY_NAME_RULE)
    .optional()
    .describe(`${DISPLAY_NAME_RULE} Defaults to the ID.`),
  description: z.string().max(500).optional(),
  visibility: z
    .enum(['private', 'public'])
    .default('private')
    .describe(
      "public lets anyone with a Mapbox token read the tiles, and so the datasources' features. Only make it public when the user asked."
    )
});

export type CreateTilesetInput = z.infer<typeof CreateTilesetInputSchema>;
