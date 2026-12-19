// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { ListTilesetsTool } from '../../../src/tools/list-tilesets-tool/ListTilesetsTool.js';
import type { ListTilesetsOutput } from '../../../src/tools/list-tilesets-tool/ListTilesetsTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import { apiTileset, routes, withToken } from '../tilesets/tilesetRoutes.js';

const LIST = 'GET /tilesets/v2/penny';

describe('ListTilesetsTool', () => {
  it('lists the account tilesets with the next page cursor', async () => {
    const { httpRequest, mockHttpRequest } = routes({
      [LIST]: {
        status: 200,
        body: [
          apiTileset({ preview: { version: 'b' }, latest: { version: 'a' } })
        ],
        headers: {
          link: '<https://api.mapbox.com/tilesets/v2/penny?start=abc&access_token=x>; rel="next"'
        }
      }
    });
    const result = await new ListTilesetsTool({ httpRequest }).run(
      { limit: 10 },
      withToken
    );
    expect(result.isError).toBe(false);
    expect(structuredOf<ListTilesetsOutput>(result)).toEqual({
      tilesets: [
        {
          id: 'penny.trees',
          name: 'Trees',
          type: 'vector',
          visibility: 'private',
          modified: '2026-12-02T00:00:00.000Z',
          workbench_url:
            'https://console.mapbox.com/data-workbench/penny.trees/edit',
          published_version: 'a',
          unpublished_changes: true
        }
      ],
      next_start: 'abc'
    });
    expect(textOf(result)).toContain(
      'penny.trees "Trees" (vector, private, published, unpublished changes): https://console.mapbox.com/data-workbench/penny.trees/edit'
    );
    expect(
      new URL(mockHttpRequest.mock.calls[0][0]).searchParams.get('limit')
    ).toBe('10');
  });

  it('says when the account has none', async () => {
    const { httpRequest } = routes({ [LIST]: { status: 200, body: [] } });
    const result = await new ListTilesetsTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(textOf(result)).toBe('This account has no tilesets.');
  });

  it('names the scope a refused token lacks', async () => {
    const { httpRequest } = routes({
      [LIST]: { status: 403, body: { message: 'Forbidden' } }
    });
    const result = await new ListTilesetsTool({ httpRequest }).run(
      {},
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('with the tilesets:list scope');
  });
});
