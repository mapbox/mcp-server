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

/** The center of a geometry's bounding box, rounded to about a meter. */
function lnglat(geometry: unknown): [number, number] | undefined {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const walk = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number') {
      west = Math.min(west, node[0]);
      east = Math.max(east, node[0]);
      south = Math.min(south, node[1] as number);
      north = Math.max(north, node[1] as number);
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
      const numbers = values as number[];
      const entry = {
        min: Math.min(...numbers),
        max: Math.max(...numbers),
        mean:
          Math.round(
            (numbers.reduce((a, b) => a + b, 0) / numbers.length) * 1000
          ) / 1000,
        count: numbers.length
      };
      if (!fits(key, entry))
        return { numeric_stats, value_counts, stats_truncated: true };
      numeric_stats[key] = entry;
      continue;
    }
    const counts = new Map<unknown, number>();
    for (const v of values) {
      if (typeof v !== 'object') counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    if (
      counts.size === 0 ||
      counts.size > MAX_DISTINCT_FOR_COUNTS ||
      counts.size === values.length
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

function sample(features: Feature[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  let chars = 0;
  for (const f of features.slice(0, MAX_SAMPLE_ROWS)) {
    const row = {
      id: f.id,
      lnglat: lnglat(f.geometry),
      ...Object.fromEntries(
        Object.entries(f.properties ?? {}).map(([k, v]) => [k, clip(v)])
      ),
      ...(f._mbx && { _mbx: f._mbx })
    };
    chars += JSON.stringify(row).length;
    if (chars > MAX_SAMPLE_CHARS) break;
    rows.push(row);
  }
  return rows;
}

/** A page of matches as counts, stats and a sample, small enough for a model's context. */
export function summarize(page: QueryDatasourceOutput): Summary {
  const features = page.features ?? [];
  return {
    _mbx: page._mbx,
    returned: features.length,
    ...stats(features),
    sample: sample(features)
  };
}

export function summaryText(summary: Summary): string {
  const { _mbx, returned = 0, sample = [] } = summary;
  const lines: string[] = [
    returned === 0
      ? 'No features matched.'
      : `${returned} features returned (datasource version ${_mbx.version}).`
  ];
  if (_mbx.continue) {
    lines.push(
      `More features may match: repeat the query unchanged with continue "${_mbx.continue}" for the next page.`
    );
  } else if (_mbx.distance_cutoff !== undefined) {
    lines.push(
      `Matches are complete only up to a distance of ${_mbx.distance_cutoff}; features farther away may match too.`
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
    lines.push(
      '',
      `Sample (${sample.length} of ${returned}), each with lnglat, a representative [longitude, latitude]:`,
      ...sample.map((row) => JSON.stringify(row))
    );
  }
  if (returned > 0) {
    lines.push(
      '',
      'This is a summary. To get the features themselves as GeoJSON, with exact geometries and full ' +
        'property values, repeat the query with raw: true.'
    );
  }
  return lines.join('\n');
}
