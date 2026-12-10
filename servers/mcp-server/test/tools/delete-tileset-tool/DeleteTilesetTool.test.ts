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

  function inApp(elicitInput: () => Promise<unknown>) {
    return {
      server: {
        getClientCapabilities: () => ({ elicitation: {} }),
        elicitInput,
        sendLoggingMessage: () => {}
      },
      registerTool: () => {}
    } as unknown as Parameters<DeleteTilesetTool['installTo']>[0];
  }

  it.each([
    [
      'declines',
      async () => ({ action: 'accept', content: { confirm: false } }),
      false
    ],
    [
      "can't be asked",
      async () => {
        throw new Error('elicitation failed');
      },
      true
    ]
  ])(
    'deletes nothing when the user %s in the app',
    async (_, elicitInput, isError) => {
      const { httpRequest, calls } = routes({
        [`DELETE ${TILESET}`]: { status: 204 }
      });
      const tool = new DeleteTilesetTool({ httpRequest });
      tool.installTo(inApp(elicitInput));

      const result = await tool.run({ tileset: 'trees' }, withToken);

      expect(calls()).toEqual([]);
      expect(result.isError).toBe(isError);
      expect(textOf(result)).toContain('nothing was deleted');
    }
  );

  it('deletes once the user confirms in the app', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(
      inApp(async () => ({ action: 'accept', content: { confirm: true } }))
    );

    await tool.run({ tileset: 'trees' }, withToken);

    expect(calls()).toEqual([`DELETE ${TILESET}`]);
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
