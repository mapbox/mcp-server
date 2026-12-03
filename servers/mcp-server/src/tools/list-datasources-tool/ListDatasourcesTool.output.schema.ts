// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';

export const DatasourceSummarySchema = z.object({
  id: z.string().describe('The datasource ID, used by the other tools'),
  display_name: z
    .string()
    .nullable()
    .describe('The name shown in Data Workbench, if it has one'),
  empty: z.boolean().describe('Whether the datasource has no data yet')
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
