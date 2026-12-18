// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect, vi } from 'vitest';
import { DeleteTilesetTool } from '../../../src/tools/delete-tileset-tool/DeleteTilesetTool.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import {
  TILESET,
  routes,
  token,
  withToken
} from '../tilesets/tilesetRoutes.js';

describe('DeleteTilesetTool', () => {
  async function requestConfirmation(tool: DeleteTilesetTool) {
    const result = await tool.run({ tileset: 'trees' }, withToken);
    const output = structuredOf<{ confirmation_id: string }>(result);
    expect(output).toEqual({
      tileset: 'penny.trees',
      deleted: false,
      confirmation_id: expect.any(String)
    });
    expect(textOf(result)).toContain('penny.trees');
    return { tileset: 'penny.trees', confirmation_id: output.confirmation_id };
  }

  it.each([{}, { elicitation: { url: {} } }])(
    'requires a second call without form support (%j)',
    async (capabilities) => {
      const { httpRequest, calls } = routes({
        [`DELETE ${TILESET}`]: { status: 204 }
      });
      const tool = new DeleteTilesetTool({ httpRequest });
      const elicitInput = vi.fn();
      tool.installTo(inApp(elicitInput, capabilities));
      const input = await requestConfirmation(tool);
      expect(calls()).toEqual([]);
      const result = await tool.run(input, withToken);
      expect(calls()).toEqual([`DELETE ${TILESET}`]);
      expect(result.structuredContent).toEqual({
        tileset: 'penny.trees',
        deleted: true
      });
      expect((await tool.run(input, withToken)).isError).toBe(true);
      expect(calls()).toHaveLength(1);
      expect(elicitInput).not.toHaveBeenCalled();
    }
  );

  it('rejects a confirmation for a different tileset or token, or one that expired', async () => {
    const { httpRequest, calls } = routes({});
    const tool = new DeleteTilesetTool({ httpRequest });
    const input = await requestConfirmation(tool);
    const otherToken = {
      http: { authInfo: { token: `${token}2` } }
    } as typeof withToken;
    expect(
      (await tool.run({ ...input, tileset: 'roads' }, withToken)).isError
    ).toBe(true);
    expect((await tool.run(input, otherToken)).isError).toBe(true);
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(6 * 60_000);
      expect((await tool.run(input, withToken)).isError).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    expect(calls()).toEqual([]);
  });

  const approve = async () => ({
    action: 'accept',
    content: { confirm: true }
  });

  function inApp(
    elicitInput: () => Promise<unknown>,
    capabilities: object = { elicitation: { form: {} } }
  ) {
    return {
      server: {
        getClientCapabilities: () => capabilities,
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

  it('ignores a late approval after the tool call is cancelled', async () => {
    const { httpRequest, calls } = routes({});
    const controller = new AbortController();
    const { signal } = controller;
    const elicitInput = vi.fn(async () => {
      controller.abort();
      return { action: 'accept', content: { confirm: true } };
    });
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(inApp(elicitInput));

    const mcpReq = { ...withToken.mcpReq, signal };
    await tool.run({ tileset: 'trees' }, { ...withToken, mcpReq });
    expect(elicitInput).toHaveBeenCalledWith(expect.anything(), { signal });
    expect(calls()).toEqual([]);
  });

  it('deletes once the user confirms in the app', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(inApp(approve));

    await tool.run({ tileset: 'trees' }, withToken);

    expect(calls()).toEqual([`DELETE ${TILESET}`]);
  });

  it('says when there is no such tileset', async () => {
    const { httpRequest } = routes({});
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(inApp(approve));
    const result = await tool.run({ tileset: 'trees' }, withToken);
    expect(textOf(result)).toBe('No tileset `penny.trees`.');
  });

  it('names the scopes a refused token needs', async () => {
    const { httpRequest } = routes({
      [`DELETE ${TILESET}`]: { status: 403, body: { message: 'Forbidden' } }
    });
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(inApp(approve));
    const result = await tool.run({ tileset: 'trees' }, withToken);
    expect(textOf(result)).toContain(
      'tilesets:write and datasources:read scopes'
    );
  });
});
