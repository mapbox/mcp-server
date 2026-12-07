// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { QueryDatasourceOutput } from './QueryDatasourceTool.output.schema.js';

const MAX_SAMPLE_ROWS = 50;
const MAX_SAMPLE_CHARS = 20_000;
const MAX_STATS_CHARS = 10_000;
const MAX_VALUE_CHARS = 200;
const MAX_COUNTED_VALUES = 10;
// More distinct values than this and counts say little about the property.
const MAX_DISTINCT_FOR_COUNTS = 50;

type Feature = NonNullable<QueryDatasourceOutput['features']>[number];
type Summary = Omit<QueryDatasourceOutput, 'type' | 'features'>;

function clip(value: unknown): unknown {
  const text =
    typeof value === 'string'
      ? value
      : value !== null && typeof value === 'object'
        ? JSON.stringify(value)
        : undefined;
  return text !== undefined && text.length > MAX_VALUE_CHARS
    ? `${text.slice(0, MAX_VALUE_CHARS)}…`
    : value;
}

/** The center of a geometry's bounding box, rounded to about a meter: approximate, and off for one crossing the antimeridian. */
function lnglat(geometry: unknown): [number, number] | undefined {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const walk = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      west = Math.min(west, node[0]);
      east = Math.max(east, node[0]);
      south = Math.min(south, node[1]);
      north = Math.max(north, node[1]);
    } else node.forEach(walk);
  };
  walk((geometry as { coordinates?: unknown } | null)?.coordinates);
  if (west === Infinity) return undefined;
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  return [round((west + east) / 2), round((south + north) / 2)];
}

function stats(
  features: Feature[]
): Pick<Summary, 'numeric_stats' | 'value_counts' | 'stats_truncated'> {
  const columns = new Map<string, unknown[]>();
  for (const { properties } of features) {
    for (const [key, value] of Object.entries(properties ?? {})) {
      if (value == null) continue;
      const column = columns.get(key);
      if (column) column.push(value);
      else columns.set(key, [value]);
    }
  }

  const numeric_stats: NonNullable<Summary['numeric_stats']> = {};
  const value_counts: NonNullable<Summary['value_counts']> = {};
  let chars = 0;
  const fits = (key: string, entry: unknown) =>
    (chars += key.length + JSON.stringify(entry).length) <= MAX_STATS_CHARS;
  for (const [key, values] of columns) {
    if (values.every((v) => typeof v === 'number')) {
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      for (const n of values as number[]) {
        min = Math.min(min, n);
        max = Math.max(max, n);
        sum += n;
      }
      const entry = {
        min,
        max,
        mean: Number((sum / values.length).toPrecision(6)),
        count: values.length
      };
      if (!fits(key, entry))
        return { numeric_stats, value_counts, stats_truncated: true };
      numeric_stats[key] = entry;
      continue;
    }
    const counts = new Map<unknown, number>();
    let counted = 0;
    for (const v of values) {
      if (typeof v === 'object') continue;
      counts.set(v, (counts.get(v) ?? 0) + 1);
      counted++;
    }
    if (
      counts.size === 0 ||
      counts.size > MAX_DISTINCT_FOR_COUNTS ||
      counts.size === counted
    ) {
      continue;
    }
    const top = [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_COUNTED_VALUES)
      .map(([value, count]) => ({ value: clip(value), count }));
    if (!fits(key, top))
      return { numeric_stats, value_counts, stats_truncated: true };
    value_counts[key] = top;
  }
  return { numeric_stats, value_counts };
}

function sample(features: Feature[]): {
  rows: Record<string, unknown>[];
  cut: boolean;
} {
  const rows: Record<string, unknown>[] = [];
  let chars = 0;
  let cut = false;
  for (const f of features.slice(0, MAX_SAMPLE_ROWS)) {
    let rowCut = false;
    const center = lnglat(f.geometry);
    const row = {
      id: f.id,
      ...(center && { lnglat: center }),
      properties: Object.fromEntries(
        Object.entries(f.properties ?? {}).map(([k, v]) => {
          const clipped = clip(v);
          if (clipped !== v) rowCut = true;
          return [k, clipped];
        })
      ),
      ...(f._mbx && { _mbx: f._mbx })
    };
    chars += JSON.stringify(row).length;
    if (chars > MAX_SAMPLE_CHARS) break;
    rows.push(row);
    cut ||= rowCut;
  }
  return { rows, cut };
}

/** A page of matches as counts, stats and a sample, small enough for a model's context. */
export function summarize(page: QueryDatasourceOutput): Summary {
  const features = page.features ?? [];
  const { rows, cut } = sample(features);
  return {
    _mbx: page._mbx,
    returned: features.length,
    ...stats(features),
    sample: rows,
    ...(cut && { values_cut: true })
  };
}

export function summaryText(summary: Summary): string {
  const { _mbx, returned = 0, sample = [] } = summary;
  const lines: string[] = [
    returned === 0 && _mbx.complete
      ? 'No features matched.'
      : `${returned} ${returned === 1 ? 'feature' : 'features'} returned (datasource version ${_mbx.version}).`
  ];
  if (_mbx.continue) {
    lines.push(
      `More features may match: repeat the query unchanged, with the same raw value, with continue "${_mbx.continue}" for the next page.`
    );
  } else if (_mbx.distance_cutoff !== undefined) {
    const unit = (sample[0]?._mbx as { distance_unit?: string } | undefined)
      ?.distance_unit;
    lines.push(
      `Matches are complete only up to a distance of ${_mbx.distance_cutoff}${unit ? ` ${unit}` : ''}; features farther away may match too.`
    );
  } else if (returned > 0) {
    lines.push(
      _mbx.complete ? 'These are all the matches.' : 'More features may match.'
    );
  }

  const numeric = Object.entries(summary.numeric_stats ?? {}).map(
    ([key, s]) =>
      `- ${key}: min ${s.min}, max ${s.max}, mean ${s.mean} (${s.count} values)`
  );
  const counted = Object.entries(summary.value_counts ?? {}).map(
    ([key, top]) =>
      `- ${key}: ${top.map((v) => `${JSON.stringify(v.value)} (${v.count})`).join(', ')}`
  );
  if (numeric.length || counted.length) {
    lines.push(
      '',
      'Over the returned features:',
      ...numeric,
      ...counted,
      ...(summary.stats_truncated ? ['(more properties left out)'] : [])
    );
  }
  if (sample.length) {
    const located = sample.some((row) => 'lnglat' in row);
    lines.push(
      '',
      `Sample (${sample.length} of ${returned})` +
        (located
          ? ', each with lnglat, an approximate [longitude, latitude] (its bounding-box center):'
          : ':'),
      ...sample.map((row) => JSON.stringify(row))
    );
  } else if (returned > 0) {
    lines.push(
      '',
      'Sample left out: each feature is too long to show; narrow it with result.select.'
    );
  }
  const missing = [
    sample.some((row) => 'lnglat' in row) && 'exact geometries',
    sample.length < returned && 'every returned feature',
    summary.values_cut && 'full property values'
  ].filter((need): need is string => Boolean(need));
  if (missing.length) {
    const needs =
      missing.length === 1
        ? missing[0]
        : `${missing.slice(0, -1).join(', ')} or ${missing.at(-1)}`;
    lines.push(
      '',
      `This is a summary. Only if you need ${needs}, get the GeoJSON: repeat the query with raw: ` +
        'true and no continue, since a continue token only works with the same raw value.'
    );
  }
  return lines.join('\n');
}
