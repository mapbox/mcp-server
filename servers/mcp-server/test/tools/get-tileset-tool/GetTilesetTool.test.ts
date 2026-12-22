// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { GetTilesetTool } from '../../../src/tools/get-tileset-tool/GetTilesetTool.js';
import type { GetTilesetOutput } from '../../../src/tools/get-tileset-tool/GetTilesetTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import {
  TILESET,
  apiJob,
  apiTileset,
  routes,
  withToken
} from '../tilesets/tilesetRoutes.js';

const recipe = {
  version: 1,
  layers: {
    trees: {
      source: 'mapbox://datasource/penny/trees',
      minzoom: 0,
      maxzoom: 10
    }
  }
};

describe('GetTilesetTool', () => {
  it('combines the tileset, its recipe and its latest job', async () => {
    const { httpRequest } = routes({
      [`GET ${TILESET}`]: {
        status: 200,
        body: apiTileset({
          preview: { version: 'v2' },
          latest: { version: 'v2' }
        })
      },
      [`GET ${TILESET}/recipe`]: {
        status: 200,
        body: { recipe, version: 'v2' }
      },
      [`GET ${TILESET}/jobs`]: {
        status: 200,
        body: [apiJob('success', { cu: 1.5, version: undefined })]
      }
    });
    const result = await new GetTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    const output = structuredOf<GetTilesetOutput>(result);
    expect(output).toMatchObject({
      id: 'penny.trees',
      published_version: 'v2',
      unpublished_changes: false,
      recipe,
      latest_job: { job_id: 'job1', stage: 'success', done: true, cu: 1.5 }
    });
    expect(textOf(result)).toContain(
      'Job job1 published `penny.trees`. It used 1.5 CU.'
    );
    expect(textOf(result)).not.toMatch(/render_map_tool|redraw_map/);
    expect(textOf(result).match(/https:\/\/\S+/g)).toEqual([
      output.workbench_url
    ]);
  });

  it('keeps the latest job and reports the oldest unfinished publish', async () => {
    const { httpRequest, mockHttpRequest, calls } = routes({
      [`GET ${TILESET}`]: { status: 200, body: apiTileset() },
      [`GET ${TILESET}/jobs`]: {
        status: 200,
        body: [
          apiJob('queued', { id: 'job3' }),
          apiJob('superseded', { id: 'job2' }),
          apiJob('processing')
        ],
        headers: {
          link: `<https://api.mapbox.com${TILESET}/jobs?start=abc>; rel="next"`
        }
      }
    });
    const result = await new GetTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(calls()).toHaveLength(3);
    const jobs = mockHttpRequest.mock.calls
      .map(([url]) => new URL(url))
      .find((url) => url.pathname === `${TILESET}/jobs`);
    expect(jobs?.searchParams.get('limit')).toBe('10');
    expect(result.structuredContent).toMatchObject({
      latest_job: { job_id: 'job3', stage: 'queued' },
      running_job_id: 'job1',
      running_job_unknown: true
    });
    expect(textOf(result)).toContain('job3');
    expect(textOf(result)).toContain('job1');
    expect(textOf(result)).toContain('get_tileset_job_tool');
  });

  it.each(['queued', 'processing'])(
    'reports a %s job and warns about a possible older publish on the next page',
    async (stage) => {
      const { httpRequest, calls } = routes({
        [`GET ${TILESET}`]: { status: 200, body: apiTileset() },
        [`GET ${TILESET}/jobs`]: {
          status: 200,
          body: [
            apiJob(stage, { id: 'J10' }),
            ...Array.from({ length: 9 }, (_, i) =>
              apiJob('superseded', { id: `J${9 - i}` })
            )
          ],
          headers: {
            link: `<https://api.mapbox.com${TILESET}/jobs?start=abc>; rel="next"`
          }
        }
      });
      const result = await new GetTilesetTool({ httpRequest }).run(
        { tileset: 'trees' },
        withToken
      );
      expect(calls()).toHaveLength(3);
      expect(result.structuredContent).toMatchObject({
        running_job_id: 'J10',
        running_job_unknown: true
      });
      expect(textOf(result)).toContain('job_id J10');
      expect(textOf(result)).toContain('An older publish may still be running');
      expect(textOf(result)).toContain('Jobs tab in Data Workbench');
    }
  );

  it.each([
    ['start', '"next"'],
    ['page', '"next"'],
    ['page', 'next']
  ])(
    'recognizes a relative next link with a %s parameter and rel=%s',
    async (key, relation) => {
      const { httpRequest } = routes({
        [`GET ${TILESET}`]: { status: 200, body: apiTileset() },
        [`GET ${TILESET}/jobs`]: {
          status: 200,
          body: [apiJob('superseded')],
          headers: {
            link: `<?${key}=abc&access_token=hidden>; rel=${relation}`
          }
        }
      });
      const result = await new GetTilesetTool({ httpRequest }).run(
        { tileset: 'trees' },
        withToken
      );
      const output = structuredOf<GetTilesetOutput>(result);
      expect(output.running_job_unknown).toBe(true);
      expect(output.running_job_id).toBeUndefined();
      expect(textOf(result)).toContain('may still be running');
      expect(textOf(result)).not.toContain('hidden');
      expect(textOf(result)).toContain('Jobs tab in Data Workbench');
      expect(textOf(result)).toContain(
        'https://console.mapbox.com/data-workbench/penny.trees/edit'
      );
    }
  );

  it.each([
    ['503', async () => new Response(null, { status: 503 })],
    [
      'connection failure',
      async () => {
        throw new TypeError('fetch failed');
      }
    ],
    ['unreadable body', async () => new Response('bad JSON')],
    ['missing job ID', async () => Response.json([{ stage: 'queued' }])]
  ] as const)(
    'keeps the tileset and recipe when the job list fails (%s)',
    async (_, getJobs) => {
      const { httpRequest } = routes({
        [`GET ${TILESET}`]: { status: 200, body: apiTileset() },
        [`GET ${TILESET}/recipe`]: { status: 200, body: { recipe } }
      });
      const tool = new GetTilesetTool({
        httpRequest: (url, init) =>
          new URL(String(url)).pathname.endsWith('/jobs')
            ? getJobs()
            : httpRequest(url, init)
      });
      const result = await tool.run({ tileset: 'trees' }, withToken);
      expect(result.isError).toBe(false);
      const output = structuredOf<GetTilesetOutput>(result);
      expect(output).toMatchObject({
        id: 'penny.trees',
        recipe,
        running_job_unknown: true
      });
      expect(output.latest_job).toBeUndefined();
      expect(textOf(result)).toContain("Couldn't check publish jobs");
      expect(textOf(result)).toContain('before publishing again');
    }
  );

  it.each([401, 403])(
    'includes the read scopes when only the job list returns %i',
    async (status) => {
      const { httpRequest } = routes({
        [`GET ${TILESET}`]: { status: 200, body: apiTileset() },
        [`GET ${TILESET}/recipe`]: { status: 200, body: { recipe } },
        [`GET ${TILESET}/jobs`]: { status, body: { message: 'Access denied' } }
      });
      const result = await new GetTilesetTool({ httpRequest }).run(
        { tileset: 'trees' },
        withToken
      );
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toMatchObject({
        recipe,
        running_job_unknown: true
      });
      expect(result.structuredContent).not.toHaveProperty('accessDenied');
      expect(textOf(result)).toContain(
        'tilesets:read and datasources:read scopes'
      );
      expect(textOf(result)).toContain('before publishing again');
    }
  );

  it('describes a tileset with no recipe or jobs yet', async () => {
    const { httpRequest } = routes({
      [`GET ${TILESET}`]: { status: 200, body: apiTileset() }
    });
    const result = await new GetTilesetTool({ httpRequest }).run(
      { tileset: 'penny.trees' },
      withToken
    );
    expect(result.isError).toBe(false);
    const output = structuredOf<GetTilesetOutput>(result);
    expect(output.recipe).toBeUndefined();
    expect(output.running_job_unknown).toBeUndefined();
    expect(output.latest_job).toBeUndefined();
    expect(textOf(result)).toContain('No recipe yet.');
  });

  it('says when there is no such tileset', async () => {
    const { httpRequest } = routes({});
    const result = await new GetTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(textOf(result)).toBe('No tileset `penny.trees`.');
  });

  it('names both scopes a refused token needs', async () => {
    const { httpRequest } = routes({
      [`GET ${TILESET}`]: { status: 200, body: apiTileset() },
      [`GET ${TILESET}/recipe`]: { status: 403, body: { message: 'Forbidden' } }
    });
    const result = await new GetTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('403: Forbidden');
    expect(textOf(result)).toContain(
      'with the tilesets:read and datasources:read scopes'
    );
  });
});
