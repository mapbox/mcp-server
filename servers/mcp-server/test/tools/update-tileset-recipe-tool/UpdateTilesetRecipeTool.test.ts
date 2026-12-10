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
          maxzoom: 8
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

  it('says when there is no such tileset', async () => {
    const { httpRequest } = routes({});
    const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(textOf(result)).toBe('No tileset `penny.trees`.');
  });
});
