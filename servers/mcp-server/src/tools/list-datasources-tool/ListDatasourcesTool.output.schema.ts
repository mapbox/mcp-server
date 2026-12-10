// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const DatasourceSummarySchema = z.object({
  id: z.string().describe('The datasource ID, used by the other tools'),
  display_name: z
    .string()
    .nullable()
    .optional()
    .describe(
      "The name shown in Data Workbench, if it has one. Absent when the datasource's details couldn't be read."
    ),
  empty: z
    .boolean()
    .optional()
    .describe(
      "Whether the datasource has no data yet. Absent when its details couldn't be read."
    )
});

export const ListDatasourcesOutputSchema = z.object({
  datasources: z.array(DatasourceSummarySchema),
  next_start: z
    .string()
    .optional()
    .describe('Pass as `start` for the next page. Absent on the last page.')
});

export type DatasourceSummary = z.infer<typeof DatasourceSummarySchema>;
export type ListDatasourcesOutput = z.infer<typeof ListDatasourcesOutputSchema>;
