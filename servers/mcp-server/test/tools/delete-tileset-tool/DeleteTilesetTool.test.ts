// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { DeleteTilesetTool } from '../../../src/tools/delete-tileset-tool/DeleteTilesetTool.js';
import { textOf } from '../../utils/resultTestUtils.js';
import { TILESET, routes, withToken } from '../tilesets/tilesetRoutes.js';

describe('DeleteTilesetTool', () => {
  it('deletes the tileset', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const result = await new DeleteTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(calls()).toEqual([`DELETE ${TILESET}`]);
    expect(result.structuredContent).toEqual({
      tileset: 'penny.trees',
      deleted: true
    });
  });

  it('deletes nothing when the user declines in the app', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo({
      server: {
        getClientCapabilities: () => ({ elicitation: {} }),
        elicitInput: async () => ({
          action: 'accept',
          content: { confirm: false }
        }),
        sendLoggingMessage: () => {}
      },
      registerTool: () => {}
    } as unknown as Parameters<DeleteTilesetTool['installTo']>[0]);

    const result = await tool.run({ tileset: 'trees' }, withToken);

    expect(calls()).toEqual([]);
    expect(result.structuredContent).toEqual({
      tileset: 'penny.trees',
      deleted: false
    });
  });

  it('says when there is no such tileset', async () => {
    const { httpRequest } = routes({});
    const result = await new DeleteTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(textOf(result)).toBe('No tileset `penny.trees`.');
  });

  it('names the scopes a refused token needs', async () => {
    const { httpRequest } = routes({
      [`DELETE ${TILESET}`]: { status: 403, body: { message: 'Forbidden' } }
    });
    const result = await new DeleteTilesetTool({ httpRequest }).run(
      { tileset: 'trees' },
      withToken
    );
    expect(textOf(result)).toContain(
      'tilesets:write and datasources:read scopes'
    );
  });
});
