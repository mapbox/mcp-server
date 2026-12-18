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
  });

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
    expect(textOf(result)).toContain(
      'with the tilesets:read and datasources:read scopes'
    );
  });
});
