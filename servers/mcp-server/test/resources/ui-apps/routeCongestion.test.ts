// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import * as vm from 'node:vm';
import { renderMapAppHtml } from '../../../src/resources/ui-apps/mapAppHtml.js';

type Coord = [number, number];
type LegendRow = { label: string; color: string };
type MiniPayload = {
  legend: LegendRow[];
  layers: Array<{
    data: {
      type: string;
      features?: Array<{
        geometry: { coordinates: Coord[] };
        properties: { congestion: string };
      }>;
    };
    paint: { 'line-color': unknown };
  }>;
};
type BuildFn = (coords: Coord[], route: unknown) => MiniPayload;

/** Runs the iframe's script in a VM and returns its route payload builder. */
function loadBuild(): BuildFn {
  const html = renderMapAppHtml({ publicToken: 'pk.test-token' });
  const scriptMatch = html.match(
    /<script>\n\(function\(\) \{[\s\S]*?\}\)\(\);\n<\/script>/
  );
  if (!scriptMatch) throw new Error('No inline <script> in rendered HTML');
  const scriptSource = scriptMatch[0]
    .replace(/^<script>\n/, '')
    .replace(/<\/script>$/, '');
  const fakeElement = { style: {} as Record<string, string>, textContent: '' };
  const sandbox: Record<string, unknown> = {
    window: {
      addEventListener: () => {},
      parent: { postMessage: () => {} }
    },
    document: {
      getElementById: () => fakeElement,
      createElement: () => fakeElement
    },
    URLSearchParams,
    console,
    setTimeout,
    fetch: async () => ({ ok: false, status: 599, json: async () => ({}) })
  };
  vm.createContext(sandbox);
  vm.runInContext(scriptSource, sandbox);
  const win = sandbox.window as { __buildDirectionsMiniPayload?: BuildFn };
  if (!win.__buildDirectionsMiniPayload) {
    throw new Error('window.__buildDirectionsMiniPayload was not exposed');
  }
  return win.__buildDirectionsMiniPayload;
}

const build = loadBuild();
// Five points, four segments, split over two legs.
const coords: Coord[] = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0]
];
const route = (legs: unknown[][]) => ({
  distance: 1000,
  duration: 60,
  legs: legs.map((congestion) => ({ annotation: { congestion } }))
});

describe('route congestion colors', () => {
  it('splits a congested route into runs of the same level, across legs', () => {
    const payload = build(
      coords,
      route([
        ['low', 'heavy'],
        ['heavy', 'low']
      ])
    );
    const data = payload.layers[0].data;
    expect(data.type).toBe('FeatureCollection');
    expect(
      data.features!.map((f) => [
        f.properties.congestion,
        f.geometry.coordinates
      ])
    ).toEqual([
      [
        'low',
        [
          [0, 0],
          [1, 0]
        ]
      ],
      [
        'heavy',
        [
          [1, 0],
          [2, 0],
          [3, 0]
        ]
      ],
      [
        'low',
        [
          [3, 0],
          [4, 0]
        ]
      ]
    ]);
  });

  it('colors only slowdowns, with the Traffic overlay colors', () => {
    const payload = build(
      coords,
      route([['low', 'moderate', 'severe', 'unknown']])
    );
    expect(payload.layers[0].paint['line-color']).toEqual([
      'match',
      ['get', 'congestion'],
      'moderate',
      '#ff9900',
      'heavy',
      '#ff2b3a',
      'severe',
      '#8b0a18',
      '#3b82f6'
    ]);
  });

  it('adds legend rows for the levels on the route only', () => {
    const payload = build(
      coords,
      route([['low', 'moderate', 'moderate', 'low']])
    );
    expect(payload.legend.map((r) => r.label)).toEqual([
      'Route, light traffic',
      'Moderate traffic'
    ]);
  });

  it('keeps one blue line when the whole route is light', () => {
    const payload = build(coords, route([['low', 'low', 'unknown', 'low']]));
    expect(payload.layers[0].data.type).toBe('Feature');
    expect(payload.layers[0].paint['line-color']).toBe('#3b82f6');
    expect(payload.legend).toEqual([]);
  });

  it('keeps one blue line without congestion (other profiles)', () => {
    const payload = build(coords, {
      distance: 1000,
      legs: [{ annotation: {} }]
    });
    expect(payload.layers[0].data.type).toBe('Feature');
    expect(payload.layers[0].paint['line-color']).toBe('#3b82f6');
  });

  it('ignores congestion that does not line up with the geometry', () => {
    const payload = build(coords, route([['heavy', 'heavy']]));
    expect(payload.layers[0].data.type).toBe('Feature');
    expect(payload.layers[0].paint['line-color']).toBe('#3b82f6');
  });
});
