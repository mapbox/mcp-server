// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import {
  RecipeLayersSchema,
  recipeFor,
  resolveRecipe
} from '../../../src/tools/shared/tilesetRecipes.js';
import {
  fullTilesetId,
  tilesetsErrorMessage,
  toTilesetSummary
} from '../../../src/tools/shared/tilesets.js';
import { apiTileset, token } from './tilesetRoutes.js';

describe('tilesets helpers', () => {
  it('prefixes the token account to a bare tileset ID', () => {
    expect(fullTilesetId(token, 'trees')).toBe('penny.trees');
    expect(fullTilesetId(token, 'other.trees')).toBe('other.trees');
  });

  it('tiles each datasource as a layer following its main branch', () => {
    expect(
      recipeFor('penny', [
        { datasource: 'parks', minzoom: 0, maxzoom: 10 },
        { datasource: 'trails-2', layer: 'trails', minzoom: 4, maxzoom: 12 }
      ])
    ).toEqual({
      version: 1,
      layers: {
        parks: {
          source: 'mapbox://datasource/penny/parks',
          minzoom: 0,
          maxzoom: 10,
          features: { simplification: 1 }
        },
        trails: {
          source: 'mapbox://datasource/penny/trails-2',
          minzoom: 4,
          maxzoom: 12,
          features: { simplification: 1 }
        }
      }
    });
  });

  it('takes exactly one of layers and recipe', () => {
    const recipe = { version: 1, layers: {} };
    expect(resolveRecipe('penny.trees', {})).toEqual({
      error: 'Give exactly one of layers and recipe.'
    });
    expect(
      resolveRecipe('penny.trees', {
        recipe,
        layers: [{ datasource: 'a', minzoom: 0, maxzoom: 1 }]
      })
    ).toHaveProperty('error');
    expect(resolveRecipe('penny.trees', { recipe })).toEqual({ recipe });
  });

  it('rejects a layer whose minzoom is above its maxzoom', () => {
    expect(
      RecipeLayersSchema.safeParse([{ datasource: 'a', minzoom: 13 }]).success
    ).toBe(false);
  });

  it('rejects two layers with the same name', () => {
    expect(
      RecipeLayersSchema.safeParse([{ datasource: 'a' }, { datasource: 'a' }])
        .success
    ).toBe(false);
    expect(
      RecipeLayersSchema.safeParse([
        { datasource: 'a' },
        { datasource: 'a', layer: 'b' }
      ]).success
    ).toBe(true);
  });

  it('reports unpublished changes when preview and latest differ', () => {
    expect(toTilesetSummary(apiTileset())).toMatchObject({
      unpublished_changes: false,
      published_version: undefined
    });
    expect(
      toTilesetSummary(
        apiTileset({ preview: { version: 'b' }, latest: { version: 'a' } })
      )
    ).toMatchObject({ unpublished_changes: true, published_version: 'a' });
    expect(
      toTilesetSummary(
        apiTileset({ preview: { version: 'a' }, latest: { version: 'a' } })
      ).unpublished_changes
    ).toBe(false);
  });

  it('lists each recipe validation problem', async () => {
    const response = new Response(
      JSON.stringify({
        message: 'Recipe is invalid.',
        errors: ['layers.a.minzoom: too high.', 'layers.b: unknown key']
      }),
      { status: 422 }
    );
    expect(await tilesetsErrorMessage(response)).toBe(
      '422: Recipe is invalid: layers.a.minzoom: too high; layers.b: unknown key'
    );
  });
});
