// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

const localToken = `sk.${Buffer.from(JSON.stringify({ u: 'test-user' })).toString('base64')}.local`;
process.env.MAPBOX_ACCESS_TOKEN = localToken;

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { ServerContext } from '@modelcontextprotocol/server';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import { UploadDatasourceTool } from '../../../src/tools/upload-datasource-tool/UploadDatasourceTool.js';
import type { UploadDatasourceOutput } from '../../../src/tools/upload-datasource-tool/UploadDatasourceTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';

const hostedToken = `sk.${Buffer.from(JSON.stringify({ u: 'test-user' })).toString('base64')}.hosted`;
const hosted = {
  http: { authInfo: { token: hostedToken } }
} as unknown as ServerContext;

const UPLOAD_ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

const GEOJSON = {
  type: 'FeatureCollection' as const,
  features: [
    {
      type: 'Feature' as const,
      geometry: { type: 'Point', coordinates: [-105.2, 40] },
      properties: { name: 'Boulder' }
    }
  ]
};

const COMPLETED = {
  upload_id: UPLOAD_ID,
  owner: 'test-user',
  id: 'trails',
  upload_type: 'singlepart',
  operation: 'append',
  branch: 'main',
  version: '799472732836490112',
  status: 'completed',
  warnings: [
    {
      code: 'DW101',
      message:
        'Features were dropped because they are not valid GeoJSON features',
      count: 2,
      occurrences: [
        { id: 'quake-17', location: 'features[17]' },
        { location: 'features[342]' }
      ]
    }
  ]
};

/** Over one chunk of the upload stream, so a partial read leaves some unsent. */
const BIG = {
  type: 'FeatureCollection' as const,
  features: Array.from({ length: 20_000 }, (_, i) => ({
    type: 'Feature' as const,
    geometry: { type: 'Point', coordinates: [-105.2, 40] },
    properties: { name: `point ${i}`, padding: 'x'.repeat(40) }
  }))
};

type Reply = { status: number; body?: unknown };
type Route = (method: string, path: string) => Reply | 'throw' | undefined;

function reply({ status, body }: Reply) {
  return {
    ok: status < 300,
    status,
    statusText: status < 300 ? 'OK' : 'Error',
    headers: new Headers(),
    json: async () => body,
    text: async () => JSON.stringify(body ?? {})
  };
}

/** The bytes each streamed upload delivered, by its request. */
const sentBodies = new WeakMap<RequestInit, Buffer>();

async function readAll(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** States returned by successive reads of the upload, the last one repeating. */
function setup(
  states: unknown[] = [COMPLETED],
  overrides: Route = () => undefined
) {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  let reads = 0;
  mockHttpRequest.mockImplementation(
    async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const path = new URL(url).pathname;
      if (init.body instanceof ReadableStream) {
        sentBodies.set(init, await readAll(init.body));
      }
      const override = overrides(method, path);
      if (override === 'throw') throw new TypeError('fetch failed');
      if (override) return reply(override);
      if (method === 'GET' && path === '/db/v1/datasources/test-user/trails')
        return reply({
          status: 200,
          body: {
            owner: 'test-user',
            id: 'trails',
            initial_version: null,
            branches: []
          }
        });
      if (method === 'POST' && path === '/db/v1/datasources/test-user/trails')
        return reply({
          status: 201,
          body: { id: 'trails', owner: 'test-user' }
        });
      if (path.endsWith('/uploads'))
        return reply({
          status: 202,
          body: { upload_id: UPLOAD_ID, status: 'committed' }
        });
      if (path.endsWith(`/uploads/${UPLOAD_ID}`))
        return reply({
          status: 200,
          body: states[Math.min(reads++, states.length - 1)]
        });
      return reply({ status: 404, body: { message: 'Not Found' } });
    }
  );
  return { httpRequest, mockHttpRequest };
}

function calls(mock: ReturnType<typeof setup>['mockHttpRequest']) {
  return mock.mock.calls.map(([url, init]) => {
    const parsed = new URL(url);
    return `${init?.method ?? 'GET'} ${parsed.pathname}${parsed.searchParams.has('operation') ? `?operation=${parsed.searchParams.get('operation')}` : ''}`;
  });
}

let now = 0;
const sleep = vi.fn(async (ms: number) => {
  now += ms;
});

describe('UploadDatasourceTool', () => {
  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sleep.mockClear();
  });

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    assertHeadersSent(mockHttpRequest, { expectedCalls: 3 });
  });

  it('creates the datasource, uploads the GeoJSON and reports what was dropped', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      {
        datasource: 'trails',
        mode: 'create',
        display_name: 'Trails',
        geojson: GEOJSON
      },
      hosted
    );

    expect(calls(mockHttpRequest)).toEqual([
      'POST /db/v1/datasources/test-user/trails',
      'POST /db/v1/datasources/test-user/trails/uploads?operation=append',
      `GET /db/v1/datasources/test-user/trails/uploads/${UPLOAD_ID}`
    ]);
    const [, createInit] = mockHttpRequest.mock.calls[0];
    expect(JSON.parse(createInit.body)).toEqual({ display_name: 'Trails' });
    const [uploadUrl, uploadInit] = mockHttpRequest.mock.calls[1];
    expect(new URL(uploadUrl).searchParams.get('access_token')).toBe(
      hostedToken
    );
    expect(uploadInit.headers['Content-Type']).toBe('application/octet-stream');
    expect(JSON.parse(sentBodies.get(uploadInit)!.toString())).toEqual(GEOJSON);

    expect(result.isError).toBe(false);
    const output = structuredOf<UploadDatasourceOutput>(result);
    expect(output).toEqual({
      datasource: 'trails',
      upload_id: UPLOAD_ID,
      status: 'completed',
      done: true,
      operation: 'append',
      version: '799472732836490112',
      dropped_features: 2,
      warnings: [
        {
          code: 'DW101',
          effect: 'feature dropped',
          message:
            'Features were dropped because they are not valid GeoJSON features',
          count: 2,
          examples: ['features[17] (id "quake-17")', 'features[342]']
        }
      ],
      created: true
    });
    expect(textOf(result)).toBe(
      'Created datasource `trails`. ' +
        `Upload ${UPLOAD_ID} to \`trails\` completed: version 799472732836490112.\n` +
        "2 features were dropped and aren't in the version.\n" +
        '- DW101 (feature dropped, 2): Features were dropped because they are not valid GeoJSON features. ' +
        'For example: features[17] (id "quake-17"), features[342].'
    );
  });

  it('sends an empty body to create a datasource without a display name', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(JSON.parse(mockHttpRequest.mock.calls[0][1].body)).toEqual({});
  });

  it('appends or overwrites without creating', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const tool = new UploadDatasourceTool({ httpRequest, sleep });
    await tool.run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    await tool.run(
      { datasource: 'trails', mode: 'overwrite', geojson: GEOJSON },
      hosted
    );
    expect(calls(mockHttpRequest).filter((c) => c.startsWith('POST'))).toEqual([
      'POST /db/v1/datasources/test-user/trails/uploads?operation=append',
      'POST /db/v1/datasources/test-user/trails/uploads?operation=overwrite'
    ]);
  });

  it('reports the version an append replaced, so it can be undone', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'GET' && path === '/db/v1/datasources/test-user/trails'
        ? {
            status: 200,
            body: {
              initial_version: '41',
              branches: [{ name: 'main', version: '41' }]
            }
          }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(structuredOf<UploadDatasourceOutput>(result).previous_version).toBe(
      '41'
    );
    expect(textOf(result)).toContain(
      'It replaced version 41. To undo it, restore version 41 with restore_datasource_version_tool.'
    );
  });

  it('says an undo waits for an upload that is still ingesting', async () => {
    const { httpRequest } = setup(
      [{ upload_id: UPLOAD_ID, status: 'processing' }],
      (method, path) =>
        method === 'GET' && path === '/db/v1/datasources/test-user/trails'
          ? {
              status: 200,
              body: { branches: [{ name: 'main', version: '41' }] }
            }
          : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      {
        datasource: 'trails',
        mode: 'append',
        geojson: GEOJSON,
        wait_seconds: 0
      },
      hosted
    );
    expect(structuredOf<UploadDatasourceOutput>(result).previous_version).toBe(
      '41'
    );
    expect(textOf(result)).toContain(
      'Once it completes, restoring version 41 with restore_datasource_version_tool undoes it.'
    );
  });

  it('reports no previous version after a failed upload', async () => {
    const { httpRequest } = setup(
      [{ upload_id: UPLOAD_ID, status: 'failed', error: 'Bad data' }],
      (method, path) =>
        method === 'GET' && path === '/db/v1/datasources/test-user/trails'
          ? {
              status: 200,
              body: { branches: [{ name: 'main', version: '41' }] }
            }
          : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(
      structuredOf<UploadDatasourceOutput>(result).previous_version
    ).toBeUndefined();
    expect(textOf(result)).not.toContain('restore_datasource_version_tool');
  });

  it('still uploads when the datasource detail cannot be read', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const inner = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(
      async (url: string, init?: RequestInit) => {
        if (
          (init?.method ?? 'GET') === 'GET' &&
          new URL(url).pathname === '/db/v1/datasources/test-user/trails'
        ) {
          return {
            ...reply({ status: 200 }),
            json: async () => {
              throw new SyntaxError('Unexpected token <');
            }
          };
        }
        return inner(url, init);
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBeFalsy();
    expect(
      structuredOf<UploadDatasourceOutput>(result).previous_version
    ).toBeUndefined();
  });

  it('reports no previous version for a new datasource', async () => {
    const { httpRequest } = setup();
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(
      structuredOf<UploadDatasourceOutput>(result).previous_version
    ).toBeUndefined();
    expect(textOf(result)).not.toContain('restore_datasource_version_tool');
  });

  it('says when every feature went in unchanged', async () => {
    const { httpRequest } = setup([{ ...COMPLETED, warnings: [] }]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(structuredOf<UploadDatasourceOutput>(result).dropped_features).toBe(
      0
    );
    expect(textOf(result)).toContain('Every feature was ingested unchanged.');
  });

  it("doesn't claim a clean upload when warnings weren't reported", async () => {
    const { warnings: _, ...unreported } = COMPLETED;
    const { httpRequest } = setup([unreported]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    const output = structuredOf<UploadDatasourceOutput>(result);
    expect(output.warnings).toBeUndefined();
    expect(output.dropped_features).toBeUndefined();
    expect(textOf(result)).toContain(
      "It didn't report whether any features were dropped or changed"
    );
  });

  it('labels warning codes by their range, including unknown ones', async () => {
    const { httpRequest } = setup([
      {
        ...COMPLETED,
        warnings: [
          { code: 'DW205', message: 'Geometry repaired', count: 3 },
          { code: 'DW301', message: 'Property coerced.', count: 1 },
          { code: 'DW901', message: 'Layer skipped', count: 1 },
          { code: 'DW501', message: 'Something new', count: 1 }
        ]
      }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    const output = structuredOf<UploadDatasourceOutput>(result);
    expect(output.warnings?.map((w) => w.effect)).toEqual([
      'feature modified',
      'property modified',
      'whole dataset',
      'other'
    ]);
    expect(output.dropped_features).toBe(0);
    expect(textOf(result)).not.toContain('dropped');
    expect(textOf(result)).toContain(
      '- DW301 (property modified, 1): Property coerced.'
    );
  });

  it('waits for ingestion to finish', async () => {
    const { httpRequest, mockHttpRequest } = setup([
      { upload_id: UPLOAD_ID, status: 'committed' },
      { upload_id: UPLOAD_ID, status: 'committed' },
      COMPLETED
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 1500]);
    expect(mockHttpRequest).toHaveBeenCalledTimes(5);
    expect(structuredOf<UploadDatasourceOutput>(result).status).toBe(
      'completed'
    );
  });

  it('returns the status so far once wait_seconds pass', async () => {
    const { httpRequest } = setup([
      { upload_id: UPLOAD_ID, status: 'committed' }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      {
        datasource: 'trails',
        mode: 'append',
        geojson: GEOJSON,
        wait_seconds: 5
      },
      hosted
    );
    expect(sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBe(5000);
    expect(result.isError).toBe(false);
    expect(structuredOf<UploadDatasourceOutput>(result)).toMatchObject({
      status: 'committed',
      done: false
    });
    expect(textOf(result)).toContain(
      'is still being ingested (status: committed) after 5 seconds'
    );
    expect(textOf(result)).toContain('get_datasource_upload_tool');
  });

  it('reads the status once without waiting when wait_seconds is 0', async () => {
    const { httpRequest, mockHttpRequest } = setup([
      { upload_id: UPLOAD_ID, status: 'committed' }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      {
        datasource: 'trails',
        mode: 'append',
        geojson: GEOJSON,
        wait_seconds: 0
      },
      hosted
    );
    expect(sleep).not.toHaveBeenCalled();
    expect(mockHttpRequest).toHaveBeenCalledTimes(3);
    expect(textOf(result)).toContain(
      'is still being ingested (status: committed). Check again'
    );
  });

  it('reports a failed ingestion as an error', async () => {
    const { httpRequest } = setup([
      {
        upload_id: UPLOAD_ID,
        status: 'failed',
        error: 'No valid features in the upload.'
      }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(structuredOf<UploadDatasourceOutput>(result)).toMatchObject({
      status: 'failed',
      done: true,
      error: 'No valid features in the upload.'
    });
    expect(textOf(result)).toBe(
      `Upload ${UPLOAD_ID} to \`trails\` failed: No valid features in the upload.`
    );
  });

  it('tells the agent to resubmit after a retryable failure', async () => {
    const { httpRequest } = setup([
      { upload_id: UPLOAD_ID, status: 'retry', error: 'Ingestion timed out' }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Upload the same data again to retry.');
  });

  it('asks before touching a datasource whose ID is taken', async () => {
    const { httpRequest, mockHttpRequest } = setup(
      undefined,
      (method, path) => {
        if (!path.endsWith('/trails')) return undefined;
        return method === 'POST'
          ? { status: 409, body: { message: 'Conflict' } }
          : {
              status: 200,
              body: {
                initial_version: '7',
                branches: [{ name: 'main', version: '7' }]
              }
            };
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('already exists');
    expect(textOf(result)).toContain('Ask the user');
    expect(calls(mockHttpRequest)).toEqual([
      'POST /db/v1/datasources/test-user/trails',
      'GET /db/v1/datasources/test-user/trails'
    ]);
  });

  it("asks the user when a taken ID's detail has no branch list", async () => {
    const { httpRequest } = setup(undefined, (method, path) => {
      if (!path.endsWith('/trails')) return undefined;
      return method === 'POST'
        ? { status: 409, body: { message: 'Conflict' } }
        : { status: 200, body: { id: 'trails' } };
    });
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain('Ask the user');
    expect(textOf(result)).not.toContain('is empty');
  });

  it('counts any branch as data when a taken ID is looked up', async () => {
    const { httpRequest } = setup(undefined, (method, path) => {
      if (!path.endsWith('/trails')) return undefined;
      return method === 'POST'
        ? { status: 409, body: { message: 'Conflict' } }
        : {
            status: 200,
            body: { branches: [{ name: 'draft', version: '7' }] }
          };
    });
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain('Ask the user');
  });

  it('says to append when a taken ID is an empty datasource', async () => {
    const { httpRequest, mockHttpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/trails')
        ? { status: 409, body: { message: 'Conflict' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('already exists and is empty');
    expect(textOf(result)).toContain("mode 'append'");
    expect(textOf(result)).not.toContain('Ask the user');
    expect(calls(mockHttpRequest)).not.toContain(
      'POST /db/v1/datasources/test-user/trails/uploads?operation=append'
    );
  });

  it('bounds the create by the call budget and uploads nothing once it runs out', async () => {
    const { httpRequest, mockHttpRequest } = setup(
      undefined,
      (method, path) => {
        if (method === 'POST' && path.endsWith('/trails')) {
          now += 46_000;
          throw new DOMException('The operation timed out.', 'TimeoutError');
        }
        if (method === 'GET' && path.endsWith('/trails'))
          return { status: 404, body: { message: 'Not Found' } };
        return undefined;
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(mockHttpRequest.mock.calls[0][1]?.signal).toBeInstanceOf(
      AbortSignal
    );
    expect(textOf(result)).toContain('took too long');
    expect(textOf(result)).toContain("wasn't created");
    expect(calls(mockHttpRequest).some((c) => c.includes('/uploads'))).toBe(
      false
    );
  });

  it('says nothing was uploaded when the time runs out before the upload starts', async () => {
    const { httpRequest, mockHttpRequest } = setup(
      undefined,
      (method, path) => {
        if (method === 'POST' && path.endsWith('/trails')) now += 46_000;
        return undefined;
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('nothing was uploaded');
    expect(textOf(result)).toContain("mode 'append'");
    expect(calls(mockHttpRequest).some((c) => c.includes('/uploads'))).toBe(
      false
    );
  });

  it('says nothing was uploaded when looking up the datasource fails', async () => {
    const { httpRequest, mockHttpRequest } = setup(
      undefined,
      (method, path) => {
        if (method === 'GET' && path.endsWith('/trails'))
          throw new DOMException('The operation timed out.', 'TimeoutError');
        return undefined;
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(mockHttpRequest.mock.calls[0][1]?.signal).toBeInstanceOf(
      AbortSignal
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('took too long');
    expect(textOf(result)).toContain('nothing was uploaded');
    expect(mockHttpRequest).toHaveBeenCalledTimes(1);
  });

  it('passes on why a datasource could not be created', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/trails')
        ? { status: 403, body: { message: 'Forbidden' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toBe(
      'Creating datasource `trails` failed: 403: Forbidden. This needs an access token with the datasources:write scope.'
    );
  });

  it('suggests create, without uploading, when the datasource does not exist', async () => {
    const { httpRequest, mockHttpRequest } = setup(undefined, (method, path) =>
      method === 'GET' && path.endsWith('/trails')
        ? { status: 404, body: { message: 'Not Found' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toBe(
      "No datasource `trails`. To make it, call again with mode 'create'."
    );
    expect(mockHttpRequest).toHaveBeenCalledTimes(1);
  });

  it('names the scope a lookup needs when the token is refused', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'GET' && path.endsWith('/trails')
        ? { status: 403, body: { message: 'Forbidden' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'overwrite', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toBe(
      'Looking up datasource `trails` failed: 403: Forbidden. This needs an access token with the datasources:read scope.'
    );
  });

  it('says a just-created datasource is empty when its data is rejected', async () => {
    const { httpRequest } = setup(undefined, (_, path) =>
      path.endsWith('/uploads')
        ? {
            status: 422,
            body: { message: 'Unsupported file format: detected text/csv' }
          }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toBe(
      "The Datasources API can't ingest this data: 422: Unsupported file format: detected text/csv. " +
        "The datasource `trails` was created but holds no data; upload to it again with mode 'append'."
    );
  });

  it('names the scope an upload needs when the token is refused', async () => {
    const { httpRequest } = setup(undefined, (_, path) =>
      path.endsWith('/uploads')
        ? { status: 403, body: { message: 'Forbidden' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain('datasources:write scope');
  });

  it('keeps the upload_id when the status cannot be read', async () => {
    const { httpRequest } = setup(undefined, (_, path) =>
      path.endsWith(UPLOAD_ID)
        ? { status: 403, body: { message: 'Forbidden' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      `Upload ${UPLOAD_ID} was accepted, but its status couldn't be read.`
    );
    expect(textOf(result)).toContain('datasources:read scope');
    expect(textOf(result)).toContain('get_datasource_upload_tool');
  });

  it.each([
    ['a network error', 'throw' as const],
    ['a body that is not JSON', 'not-json' as const]
  ])(
    'keeps the upload_id and warns against re-sending when a status read fails with %s',
    async (_, failure) => {
      const { httpRequest, mockHttpRequest } = setup();
      const inner = mockHttpRequest.getMockImplementation()!;
      mockHttpRequest.mockImplementation(
        async (url: string, init?: RequestInit) => {
          if (new URL(url).pathname.endsWith(UPLOAD_ID)) {
            if (failure === 'throw') throw new TypeError('fetch failed');
            return {
              ...reply({ status: 200 }),
              json: async () => {
                throw new SyntaxError('Unexpected token <');
              }
            };
          }
          return inner(url, init);
        }
      );
      const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
        { datasource: 'trails', mode: 'append', geojson: GEOJSON },
        hosted
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        `Upload ${UPLOAD_ID} was accepted, but its status couldn't be read.`
      );
      expect(textOf(result)).toContain("Don't upload the same data again");
    }
  );

  it('gives up a status read that would outlast the call', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const inner = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(
      async (url: string, init?: RequestInit) => {
        if (new URL(url).pathname.endsWith(UPLOAD_ID)) {
          expect(init?.signal).toBeInstanceOf(AbortSignal);
          throw new DOMException('The operation timed out.', 'TimeoutError');
        }
        return inner(url, init);
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain(
      `Upload ${UPLOAD_ID} was accepted, but its status couldn't be read.`
    );
    expect(textOf(result)).toContain('took too long');
  });

  it('warns against re-sending when an accepted upload has no upload_id', async () => {
    const { httpRequest, mockHttpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/uploads')
        ? { status: 202, body: { status: 'committed' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain("its upload_id couldn't be read");
    expect(textOf(result)).toContain("Don't upload the same data again");
    expect(calls(mockHttpRequest).some((c) => c.includes('undefined'))).toBe(
      false
    );
  });

  it('treats an upload_id the status tool would refuse as unreadable', async () => {
    const { httpRequest, mockHttpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/uploads')
        ? { status: 202, body: { upload_id: '../x', status: 'committed' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain("its upload_id couldn't be read");
    expect(calls(mockHttpRequest).some((c) => c.includes('/x'))).toBe(false);
  });

  it('says a just-created datasource exists when an upload_id is unreadable', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/uploads')
        ? { status: 202, body: { status: 'committed' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toMatch(/^Created datasource `trails`\. /);
    expect(textOf(result)).toContain("its upload_id couldn't be read");
  });

  it('reads again when a just-accepted upload is not found yet', async () => {
    let reads = 0;
    const { httpRequest } = setup(undefined, (_, path) =>
      path.endsWith(UPLOAD_ID) && reads++ === 0
        ? { status: 404, body: { message: 'Not Found' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(result.isError).toBeFalsy();
    expect(structuredOf<UploadDatasourceOutput>(result).status).toBe(
      'completed'
    );
  });

  it('gives at most 5 examples per warning', async () => {
    const { httpRequest } = setup([
      {
        ...COMPLETED,
        warnings: [
          {
            code: 'DW101',
            message: 'Dropped',
            count: 7,
            occurrences: Array.from({ length: 7 }, (_, i) => ({
              location: `features[${i}]`
            }))
          }
        ]
      }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(
      structuredOf<UploadDatasourceOutput>(result).warnings?.[0].examples
    ).toHaveLength(5);
  });

  it('passes on warning details', async () => {
    const { httpRequest } = setup([
      {
        ...COMPLETED,
        warnings: [
          {
            code: 'DW901',
            message: 'Layer skipped',
            count: 1,
            details: { layer: 'roads' }
          }
        ]
      }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(
      structuredOf<UploadDatasourceOutput>(result).warnings?.[0].details
    ).toEqual({ layer: 'roads' });
  });

  it('gives up sending an upload before the client times out', async () => {
    const { httpRequest, mockHttpRequest } = setup(
      undefined,
      (method, path) => {
        if (method === 'POST' && path.endsWith('/uploads')) {
          throw new DOMException('The operation timed out.', 'TimeoutError');
        }
        return undefined;
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    const upload = mockHttpRequest.mock.calls.find(([url]) =>
      new URL(url).pathname.endsWith('/uploads')
    );
    expect(upload?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(textOf(result)).toContain('still being sent after 45 seconds');
    expect(textOf(result)).toContain('add the features twice');
  });

  it('streams the data with its length', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    let sent: Buffer | undefined;
    const inner = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(
      async (url: string, init: RequestInit = {}) => {
        if (init.body instanceof ReadableStream) {
          sent = await readAll(init.body);
          expect(init.headers).toMatchObject({
            'Content-Length': String(sent.length)
          });
          expect((init as { duplex?: string }).duplex).toBe('half');
        }
        return inner(url, init);
      }
    );
    await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(JSON.parse(sent!.toString())).toEqual(GEOJSON);
  });

  it.each([
    [
      'times out',
      new DOMException('The operation timed out.', 'TimeoutError'),
      'took longer than 45 seconds'
    ],
    ['hits a network error', new TypeError('fetch failed'), 'fetch failed']
  ])(
    'says nothing was uploaded when an upload %s before all its data is sent',
    async (_, error, reason) => {
      const { httpRequest, mockHttpRequest } = setup();
      const inner = mockHttpRequest.getMockImplementation()!;
      mockHttpRequest.mockImplementation(
        async (url: string, init: RequestInit = {}) => {
          if (init.body instanceof ReadableStream) {
            await init.body.getReader().read();
            throw error;
          }
          return inner(url, init);
        }
      );
      const result = await new UploadDatasourceTool({
        httpRequest,
        sleep
      }).run(
        {
          datasource: 'trails',
          mode: 'create',
          file_path: undefined,
          geojson: BIG
        },
        hosted
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(reason);
      expect(textOf(result)).toContain('nothing was uploaded');
      expect(textOf(result)).toContain("mode 'append'");
      expect(textOf(result)).not.toContain('twice');
    }
  );

  it('counts the upload itself against wait_seconds', async () => {
    const { httpRequest, mockHttpRequest } = setup(
      [{ upload_id: UPLOAD_ID, status: 'committed' }],
      (_, path) => {
        if (path.endsWith('/uploads')) now += 30_000;
        return undefined;
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(sleep).not.toHaveBeenCalled();
    expect(mockHttpRequest).toHaveBeenCalledTimes(3);
    expect(textOf(result)).toContain('after 30 seconds');
  });

  it.each([
    ['a 5xx', { status: 504, body: { message: 'Gateway Timeout' } }],
    ['a network error', 'throw' as const]
  ])(
    'warns against appending twice when an upload fails with %s',
    async (_, failure) => {
      const { httpRequest } = setup(undefined, (method, path) =>
        method === 'POST' && path.endsWith('/uploads') ? failure : undefined
      );
      const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
        { datasource: 'trails', mode: 'create', geojson: GEOJSON },
        hosted
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        'Created datasource `trails`, but uploading to it failed'
      );
      expect(textOf(result)).toContain(
        "it's unknown whether the upload went through"
      );
      expect(textOf(result)).toContain('add the features twice');
      expect(textOf(result)).not.toContain('holds no data');
    }
  );

  it('says an overwrite is safe to repeat when its outcome is unknown', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/uploads')
        ? { status: 502, body: {} }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'overwrite', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain(
      "Uploading the same data again with mode 'overwrite' is safe."
    );
  });

  it('says how to retry when a rate-limited upload follows a create', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/uploads')
        ? { status: 429, body: { message: 'Too Many Requests' } }
        : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain(
      "was created but holds no data; upload to it again with mode 'append'"
    );
  });

  it.each([
    ['missing', 404, {}, "It wasn't created, so it's safe to try again."],
    [
      'empty',
      200,
      { initial_version: null, branches: [] },
      "The datasource exists now and is empty, so the create went through: upload to it with mode 'append'."
    ],
    [
      'with data',
      200,
      { initial_version: '1', branches: [{ name: 'main', version: '1' }] },
      'with data already exists. Ask the user'
    ],
    ['unreadable', 403, {}, 'Whether it was created is unknown']
  ])(
    'looks up whether a create that failed with a 5xx happened (%s)',
    async (_, lookup, detail, message) => {
      const { httpRequest, mockHttpRequest } = setup(
        undefined,
        (method, path) => {
          if (!path.endsWith('/trails')) return undefined;
          return method === 'POST'
            ? { status: 500, body: { message: 'Internal Server Error' } }
            : { status: lookup, body: detail };
        }
      );
      const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
        { datasource: 'trails', mode: 'create', geojson: GEOJSON },
        hosted
      );
      expect(textOf(result)).toContain(
        'Creating datasource `trails` failed (500: Internal Server Error), and nothing was uploaded.'
      );
      expect(textOf(result)).toContain(message);
      expect(calls(mockHttpRequest)).toEqual([
        'POST /db/v1/datasources/test-user/trails',
        'GET /db/v1/datasources/test-user/trails'
      ]);
    }
  );

  it('looks up whether a create that hit a network error happened', async () => {
    const { httpRequest } = setup(undefined, (method, path) =>
      method === 'POST' && path.endsWith('/trails') ? 'throw' : undefined
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain('failed (fetch failed)');
    expect(textOf(result)).toContain('The datasource exists now and is empty');
  });

  it("doesn't call an accepted upload unknown when its body can't be read", async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const inner = mockHttpRequest.getMockImplementation()!;
    mockHttpRequest.mockImplementation(
      async (url: string, init?: RequestInit) => {
        const r = await inner(url, init);
        return new URL(url).pathname.endsWith('/uploads')
          ? {
              ...r,
              json: async () => {
                throw new SyntaxError('Unexpected end of JSON input');
              }
            }
          : r;
      }
    );
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'append', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toContain(
      "was accepted, but its upload_id couldn't be read"
    );
    expect(textOf(result)).not.toContain('unknown');
  });

  it('says a created datasource is still empty after a failed ingestion', async () => {
    const { httpRequest } = setup([
      { upload_id: UPLOAD_ID, status: 'failed', error: 'Bad data' }
    ]);
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', geojson: GEOJSON },
      hosted
    );
    expect(textOf(result)).toBe(
      `Created datasource \`trails\`. Upload ${UPLOAD_ID} to \`trails\` failed: Bad data. ` +
        "The datasource holds no data from this upload; to try again, use mode 'append'."
    );
  });

  it.each([
    [{}, 'Give exactly one of geojson and file_path.'],
    [
      { geojson: GEOJSON, file_path: '/tmp/a.geojson' },
      'Give exactly one of geojson and file_path.'
    ],
    [
      { geojson: GEOJSON, mode: 'append', display_name: 'Trails' },
      "display_name only applies with mode 'create'"
    ]
  ])('rejects %j before sending anything', async (extra, message) => {
    const { httpRequest, mockHttpRequest } = setup();
    const result = await new UploadDatasourceTool({ httpRequest, sleep }).run(
      { datasource: 'trails', mode: 'create', ...extra },
      hosted
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(message);
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });

  it('rejects GeoJSON that is not a FeatureCollection of features', async () => {
    const { httpRequest, mockHttpRequest } = setup();
    const tool = new UploadDatasourceTool({ httpRequest, sleep });
    for (const geojson of [
      GEOJSON.features[0],
      { type: 'FeatureCollection', features: [] },
      { type: 'FeatureCollection', features: [{ type: 'Point' }] }
    ]) {
      const result = await tool.run(
        { datasource: 'trails', mode: 'append', geojson },
        hosted
      );
      expect(result.isError).toBe(true);
    }
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });

  describe('file_path', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'upload-datasource-'));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('uploads the file as it is', async () => {
      const path = join(dir, 'trails.kml');
      await writeFile(path, '<kml/>');
      const { httpRequest, mockHttpRequest } = setup();
      const result = await new UploadDatasourceTool({
        httpRequest,
        sleep
      }).run({ datasource: 'trails', mode: 'append', file_path: path });
      expect(result.isError).toBe(false);
      const [url, init] = mockHttpRequest.mock.calls[1];
      expect(new URL(url).searchParams.get('access_token')).toBe(localToken);
      expect(sentBodies.get(init)!.toString()).toBe('<kml/>');
    });

    it('expands ~ to the home directory', async () => {
      const home = process.env.HOME;
      process.env.HOME = dir;
      try {
        await writeFile(join(dir, 'trails.geojson'), '{}');
        const { httpRequest, mockHttpRequest } = setup();
        const result = await new UploadDatasourceTool({
          httpRequest,
          sleep
        }).run({
          datasource: 'trails',
          mode: 'append',
          file_path: '~/trails.geojson'
        });
        expect(result.isError).toBe(false);
        expect(
          sentBodies.get(mockHttpRequest.mock.calls[1][1])!.toString()
        ).toBe('{}');
      } finally {
        process.env.HOME = home;
      }
    });

    it('refuses file_path over HTTP even without a bearer token', async () => {
      const path = join(dir, 'trails.geojson');
      await writeFile(path, '{}');
      const { httpRequest, mockHttpRequest } = setup();
      const result = await new UploadDatasourceTool({
        httpRequest,
        sleep
      }).run({ datasource: 'trails', mode: 'append', file_path: path }, {
        http: {}
      } as unknown as ServerContext);
      expect(textOf(result)).toContain('file_path only works');
      expect(mockHttpRequest).not.toHaveBeenCalled();
    });

    it('only reads files for a local server on its own token', async () => {
      const path = join(dir, 'trails.geojson');
      await writeFile(path, JSON.stringify(GEOJSON));
      const { httpRequest, mockHttpRequest } = setup();
      const result = await new UploadDatasourceTool({
        httpRequest,
        sleep
      }).run({ datasource: 'trails', mode: 'append', file_path: path }, hosted);
      expect(textOf(result)).toContain(
        "file_path only works when this server runs on the user's own computer"
      );
      expect(mockHttpRequest).not.toHaveBeenCalled();
    });

    it.each([
      ['relative.geojson', 'must be an absolute path'],
      ['MISSING', 'no such file'],
      ['EMPTY', 'is empty'],
      ['DIR', 'is not a file'],
      ['FIFO', 'is not a file'],
      ['HUGE', 'is 301 MB, over the 300 MB a single upload accepts']
    ])('rejects %s', async (name, message) => {
      let path = name;
      if (name === 'MISSING') path = join(dir, 'missing.geojson');
      if (name === 'EMPTY') {
        path = join(dir, 'empty.geojson');
        await writeFile(path, '');
      }
      if (name === 'DIR') path = dir;
      if (name === 'FIFO') {
        path = join(dir, 'pipe');
        execFileSync('mkfifo', [path]);
      }
      if (name === 'HUGE') {
        path = join(dir, 'huge.geojson');
        await writeFile(path, '');
        await truncate(path, 301 * 1024 * 1024);
      }
      const { httpRequest, mockHttpRequest } = setup();
      const result = await new UploadDatasourceTool({
        httpRequest,
        sleep
      }).run({ datasource: 'trails', mode: 'create', file_path: path });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(message);
      expect(mockHttpRequest).not.toHaveBeenCalled();
    });
  });
});
