// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { CreateTilesetTool } from '../../../src/tools/create-tileset-tool/CreateTilesetTool.js';
import { textOf } from '../../utils/resultTestUtils.js';
import {
  TILESET,
  apiTileset,
  routes,
  withToken
} from '../tilesets/tilesetRoutes.js';

const CREATE = `POST ${TILESET}`;

describe('CreateTilesetTool', () => {
  it('creates a private tileset tiling each datasource as a layer', async () => {
    const { httpRequest, mockHttpRequest } = routes({
      [CREATE]: {
        status: 201,
        body: apiTileset({ preview: { version: 'v1' } })
      }
    });
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees', maxzoom: 12 }] },
      withToken
    );
    expect(result.isError).toBe(false);
    expect(textOf(result)).toContain('Nothing is tiled yet');
    expect(JSON.parse(mockHttpRequest.mock.calls[0][1].body)).toEqual({
      visibility: 'private',
      recipe: {
        version: 1,
        layers: {
          trees: {
            source: 'mapbox://datasource/penny/trees',
            minzoom: 0,
            maxzoom: 12,
            features: { simplification: 1 }
          }
        }
      }
    });
  });

  it('links to Data Workbench on production only', async () => {
    const { httpRequest } = routes({
      [CREATE]: { status: 201, body: apiTileset() }
    });
    const tool = new CreateTilesetTool({ httpRequest });
    const input = { tileset: 'trees', layers: [{ datasource: 'trees' }] };

    expect(textOf(await tool.run(input, withToken))).toContain(
      'https://console.mapbox.com/data-workbench/penny.trees/edit'
    );

    const endpoint = process.env.MAPBOX_API_ENDPOINT;
    process.env.MAPBOX_API_ENDPOINT = 'https://api.example.test/';
    try {
      expect(textOf(await tool.run(input, withToken))).not.toContain(
        'data-workbench'
      );
    } finally {
      if (endpoint === undefined) delete process.env.MAPBOX_API_ENDPOINT;
      else process.env.MAPBOX_API_ENDPOINT = endpoint;
    }
  });

  it('omits the Workbench preview for a raster recipe', async () => {
    const { httpRequest } = routes({
      [CREATE]: { status: 201, body: { ...apiTileset(), type: 'raster' } }
    });
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', recipe: { version: 1, type: 'raster', layers: {} } },
      withToken
    );
    expect(result.isError).toBe(false);
    expect(result.structuredContent).not.toHaveProperty(
      'workbench_url',
      expect.any(String)
    );
    expect(textOf(result)).not.toContain('Data Workbench');
  });

  it('sends a full recipe as given', async () => {
    const recipe = {
      version: 1,
      layers: {
        a: {
          source: 'mapbox://datasource/penny/a',
          minzoom: 0,
          maxzoom: 5,
          tiles: { union: [] }
        }
      }
    };
    const { httpRequest, mockHttpRequest } = routes({
      [CREATE]: { status: 201, body: apiTileset() }
    });
    await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', recipe },
      withToken
    );
    expect(JSON.parse(mockHttpRequest.mock.calls[0][1].body).recipe).toEqual(
      recipe
    );
  });

  it('refuses without exactly one of layers and recipe, before calling the API', async () => {
    const { httpRequest, mockHttpRequest } = routes({});
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(textOf(result)).toBe('Give exactly one of layers and recipe.');
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });

  it('asks to check the ID before creating again after a server error', async () => {
    const { httpRequest, calls } = routes({
      [CREATE]: { status: 502, body: { message: 'Bad Gateway' } }
    });
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(calls()).toEqual([CREATE]);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'unknown whether `penny.trees` was created'
    );
    expect(textOf(result)).toContain('502: Bad Gateway');
    expect(textOf(result)).toContain('get_tileset_tool before creating');
  });

  it('also asks to check the ID when the connection drops', async () => {
    const { httpRequest, mockHttpRequest } = routes({});
    mockHttpRequest.mockRejectedValueOnce(new Error('socket hang up'));
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(mockHttpRequest).toHaveBeenCalledTimes(1);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('socket hang up');
    expect(textOf(result)).toContain('get_tileset_tool before creating');
  });

  it('asks to check the existing tileset before choosing another ID', async () => {
    const { httpRequest } = routes({
      [CREATE]: { status: 409, body: { message: 'exists' } }
    });
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(textOf(result)).toContain('already exists');
    expect(textOf(result)).toContain('get_tileset_tool');
    expect(textOf(result)).not.toContain('Pick another ID');
    expect(textOf(result)).toContain('update_tileset_recipe_tool');
  });

  it('passes on what the API found wrong with the recipe', async () => {
    const { httpRequest } = routes({
      [CREATE]: {
        status: 422,
        body: {
          message:
            'layers.trees.source: datasource mapbox://datasource/penny/trees does not exist.'
        }
      }
    });
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(textOf(result)).toBe(
      'Creating tileset `penny.trees` failed: 422: layers.trees.source: datasource mapbox://datasource/penny/trees does not exist.'
    );
  });

  it.each(['Café', 'Parks (2026)', 'a'.repeat(65)])(
    'explains the display name limits for %s before creating a tileset',
    async (name) => {
      const { httpRequest, calls } = routes({});
      const result = await new CreateTilesetTool({ httpRequest }).run(
        { tileset: 'trees', name, layers: [{ datasource: 'trees' }] },
        withToken
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('64 characters');
      expect(textOf(result)).toContain('A-Z, a-z, 0-9');
      expect(calls()).toEqual([]);
    }
  );

  it('rejects uppercase IDs the API would refuse', async () => {
    const { httpRequest } = routes({});
    const result = await new CreateTilesetTool({ httpRequest }).run(
      { tileset: 'Trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(result.isError).toBe(true);
  });
});
