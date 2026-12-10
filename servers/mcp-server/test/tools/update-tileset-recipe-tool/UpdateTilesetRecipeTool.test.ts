// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { UpdateTilesetRecipeTool } from '../../../src/tools/update-tileset-recipe-tool/UpdateTilesetRecipeTool.js';
import { textOf } from '../../utils/resultTestUtils.js';
import { TILESET, routes, withToken } from '../tilesets/tilesetRoutes.js';

const PUT = `PUT ${TILESET}/recipe`;

describe('UpdateTilesetRecipeTool', () => {
  it('replaces the whole recipe', async () => {
    const { httpRequest, mockHttpRequest } = routes({
      [PUT]: { status: 200, body: { recipe: {}, version: 'v3' } }
    });
    const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
      {
        tileset: 'trees',
        layers: [{ datasource: 'trees', minzoom: 2, maxzoom: 8 }]
      },
      withToken
    );
    expect(result.isError).toBe(false);
    expect(textOf(result)).toContain('once it is published');
    expect(JSON.parse(mockHttpRequest.mock.calls[0][1].body)).toEqual({
      version: 1,
      layers: {
        trees: {
          source: 'mapbox://datasource/penny/trees',
          minzoom: 2,
          maxzoom: 8,
          features: { simplification: 1 }
        }
      }
    });
  });

  it("builds layer sources in the tileset's own account", async () => {
    const { httpRequest, mockHttpRequest } = routes({
      'PUT /tilesets/v2/org.trees/recipe': {
        status: 200,
        body: { recipe: {}, version: 'v3' }
      }
    });
    await new UpdateTilesetRecipeTool({ httpRequest }).run(
      { tileset: 'org.trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(
      JSON.parse(mockHttpRequest.mock.calls[0][1].body).layers.trees.source
    ).toBe('mapbox://datasource/org/trees');
  });

  describe('add', () => {
    const existing = {
      version: 1,
      layers: {
        trees: {
          source: 'mapbox://datasource/penny/trees',
          minzoom: 0,
          maxzoom: 14,
          features: { filter: ['==', 'kind', 'oak'] }
        }
      }
    };

    it("adds layers, keeping the tileset's others and their options", async () => {
      const { httpRequest, mockHttpRequest } = routes({
        [`GET ${TILESET}/recipe`]: {
          status: 200,
          body: { recipe: existing, version: 'v1' }
        },
        [PUT]: { status: 200, body: { recipe: {}, version: 'v2' } }
      });
      await new UpdateTilesetRecipeTool({ httpRequest }).run(
        { tileset: 'trees', add: true, layers: [{ datasource: 'parks' }] },
        withToken
      );
      const sent = JSON.parse(mockHttpRequest.mock.calls[1][1].body);
      expect(sent.layers.trees).toEqual(existing.layers.trees);
      expect(sent.layers.parks.source).toBe('mapbox://datasource/penny/parks');
    });

    it('refuses a layer name the tileset already has, changing nothing', async () => {
      const { httpRequest, calls } = routes({
        [`GET ${TILESET}/recipe`]: {
          status: 200,
          body: { recipe: existing, version: 'v1' }
        }
      });
      const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
        { tileset: 'trees', add: true, layers: [{ datasource: 'trees' }] },
        withToken
      );
      expect(textOf(result)).toContain('already has a layer named trees');
      expect(calls()).toEqual([`GET ${TILESET}/recipe`]);
    });

    it('treats a name like constructor as free, and a tileset with no recipe as empty', async () => {
      const { httpRequest, mockHttpRequest } = routes({
        [`GET ${TILESET}/recipe`]: { status: 200, body: { recipe: null } },
        [PUT]: { status: 200, body: { recipe: {}, version: 'v2' } }
      });
      const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
        {
          tileset: 'trees',
          add: true,
          layers: [{ datasource: 'parks', layer: 'constructor' }]
        },
        withToken
      );
      expect(result.isError).toBe(false);
      expect(
        Object.keys(JSON.parse(mockHttpRequest.mock.calls[1][1].body).layers)
      ).toEqual(['constructor']);
    });

    it('only works with layers', async () => {
      const { httpRequest, mockHttpRequest } = routes({});
      const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
        { tileset: 'trees', add: true, recipe: existing },
        withToken
      );
      expect(textOf(result)).toBe(
        'add works with layers, not with a full recipe.'
      );
      expect(mockHttpRequest).not.toHaveBeenCalled();
    });
  });

  it('says when there is no such tileset', async () => {
    const { httpRequest } = routes({});
    const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(textOf(result)).toBe('No tileset `penny.trees`.');
  });
});
