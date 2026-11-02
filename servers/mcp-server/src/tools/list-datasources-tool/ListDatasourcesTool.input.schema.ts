// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import z from 'zod';

export const ListDatasourcesInputSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(25)
    .describe('How many datasources to return in this page.'),
  start: z
    .string()
    .optional()
    .describe(
      'The `next_start` value from the previous page, to continue the list.'
    )
});

export type ListDatasourcesInput = z.infer<typeof ListDatasourcesInputSchema>;
