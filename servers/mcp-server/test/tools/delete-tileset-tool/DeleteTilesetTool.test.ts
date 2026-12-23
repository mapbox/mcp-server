// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { McpServer } from '@modelcontextprotocol/server';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { DeleteTilesetTool } from '../../../src/tools/delete-tileset-tool/DeleteTilesetTool.js';
import * as callBudget from '../../../src/tools/shared/callBudget.js';
import { HttpPipeline, RetryPolicy } from '../../../src/utils/httpPipeline.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import {
  TILESET,
  routes,
  token,
  withToken
} from '../tilesets/tilesetRoutes.js';

describe('DeleteTilesetTool', () => {
  afterEach(() => vi.restoreAllMocks());

  const otherToken = {
    http: { authInfo: { token: `${token}2` } }
  } as typeof withToken;

  function chatTool(
    options: ConstructorParameters<typeof DeleteTilesetTool>[0]
  ) {
    const tool = new DeleteTilesetTool(options);
    tool.installTo(inApp(vi.fn(), {}));
    return tool;
  }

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

  it('neither issues nor consumes an ID when a fresh server lacks client capabilities', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const chat = chatTool({ httpRequest });
    const input = await requestConfirmation(chat);
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(new McpServer({ name: 'stateless', version: '1.0.0' }));
    for (const args of [{ tileset: 'trees' }, input]) {
      const result = await tool.run(args, withToken);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('preserves client capabilities');
      expect(textOf(result)).toContain('Nothing was deleted');
      expect(result.structuredContent).toBeUndefined();
    }
    expect(calls()).toEqual([]);
    expect((await chat.run(input, withToken)).isError).toBe(false);
    expect(calls()).toEqual([`DELETE ${TILESET}`]);
  });

  it('rejects a confirmation for a different tileset or token, or one that expired', async () => {
    const { httpRequest, calls } = routes({});
    const tool = chatTool({ httpRequest });
    const input = await requestConfirmation(tool);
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

  it('lets another server consume a shared confirmation exactly once', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const keys = new Set<string>();
    const save = vi.fn(async (key: string, _ttlSeconds: number) => {
      keys.add(key);
      return true;
    });
    const server = () =>
      chatTool({
        httpRequest,
        confirmationStore: { save, consume: async (key) => keys.delete(key) }
      });
    const input = await requestConfirmation(server());
    expect(save).toHaveBeenCalledWith(expect.any(String), 300);
    const [key] = save.mock.calls[0];
    expect(key).not.toContain(token);
    expect(key).not.toContain(input.confirmation_id);
    expect(key).not.toContain(input.tileset);

    expect((await server().run(input, otherToken)).isError).toBe(true);
    expect(
      (await server().run({ ...input, confirmation_id: 'wrong' }, withToken))
        .isError
    ).toBe(true);
    expect(
      (await server().run({ ...input, tileset: 'roads' }, withToken)).isError
    ).toBe(true);
    expect(calls()).toEqual([]);

    const results = await Promise.all([
      server().run(input, withToken),
      server().run(input, withToken)
    ]);
    expect(results.map((result) => result.structuredContent)).toContainEqual({
      tileset: input.tileset,
      deleted: true
    });
    expect(results.filter((result) => result.isError)).toHaveLength(1);
    expect(keys.size).toBe(0);
    expect(calls()).toEqual([`DELETE ${TILESET}`]);
  });

  it('logs only the failed store operation and never falls back to local confirmations', async () => {
    const { httpRequest, calls } = routes({});
    // An ID valid in this process must not bypass the shared store.
    const local = await requestConfirmation(chatTool({ httpRequest }));
    const tool = chatTool({
      httpRequest,
      confirmationStore: {
        save: async () => false,
        consume: async () => {
          throw new Error('private backend details');
        }
      }
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const input of [{ tileset: 'trees' }, local]) {
      const result = await tool.run(input, withToken);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('Nothing was deleted');
      expect(textOf(result)).toContain('server operator');
      expect(textOf(result)).not.toContain('private backend details');
      expect(result.structuredContent).toBeUndefined();
    }
    expect(warn.mock.calls).toEqual([
      ['delete_tileset_tool confirmation store save failed.'],
      ['delete_tileset_tool confirmation store consume failed.']
    ]);
    expect(calls()).toEqual([]);
  });

  it.each(['save', 'consume'])(
    'stops and warns when a stalled %s reaches the call deadline',
    async (action) => {
      const { httpRequest, calls } = routes({});
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const timeout = new AbortController();
      const budget = vi
        .spyOn(callBudget, 'budget')
        .mockReturnValue(timeout.signal);
      const pending = Promise.withResolvers<boolean>();
      const stall = () => {
        timeout.abort();
        return pending.promise;
      };
      const tool = chatTool({
        httpRequest,
        confirmationStore: { save: stall, consume: stall }
      });
      const input =
        action === 'save'
          ? { tileset: 'trees' }
          : { tileset: 'trees', confirmation_id: 'pending' };
      const mcpReq = {
        ...withToken.mcpReq,
        signal: new AbortController().signal
      };
      const result = await tool.run(input, { ...withToken, mcpReq });
      expect(budget).toHaveBeenCalledWith(expect.any(Number), 45_000);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(textOf(result)).toContain('timed out');
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        `delete_tileset_tool confirmation store ${action} timed out.`
      );
      pending.resolve(true);
      await pending.promise;
      expect(calls()).toEqual([]);
    }
  );

  it.each(['save', 'consume'])(
    'rejects a late %s even before the timeout callback runs',
    async (action) => {
      const { httpRequest, calls } = routes({});
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const late = async () => {
        // The store can finish while the event loop is too busy to run timers.
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 45_000);
        return true;
      };
      const tool = chatTool({
        httpRequest,
        confirmationStore: { save: late, consume: late }
      });
      const input = {
        tileset: 'trees',
        confirmation_id: action === 'consume' ? 'pending' : undefined
      };
      const result = await tool.run(input, withToken);
      expect(textOf(result)).toContain('timed out');
      expect(result.structuredContent).toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        `delete_tileset_tool confirmation store ${action} timed out.`
      );
      expect(calls()).toEqual([]);
    }
  );

  it('stops waiting for a shared confirmation on cancellation and ignores a late success', async () => {
    const { httpRequest, calls } = routes({});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const controller = new AbortController();
    const pending = Promise.withResolvers<boolean>();
    const tool = chatTool({
      httpRequest,
      confirmationStore: {
        save: async () => true,
        consume: () => {
          controller.abort();
          return pending.promise;
        }
      }
    });
    const input = await requestConfirmation(tool);
    const mcpReq = { ...withToken.mcpReq, signal: controller.signal };
    const result = await tool.run(input, { ...withToken, mcpReq });
    expect(result.isError).toBe(true);
    pending.resolve(true);
    await pending.promise;
    expect(calls()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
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
    new Error('elicitation failed'),
    new DOMException('Form timed out', 'TimeoutError')
  ])('stops without issuing a chat confirmation after %s', async (error) => {
    const { httpRequest, calls } = routes({});
    const tool = new DeleteTilesetTool({ httpRequest });
    const elicitInput = vi.fn().mockRejectedValue(error);
    tool.installTo(inApp(elicitInput));

    const result = await tool.run({ tileset: 'trees' }, withToken);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Nothing was deleted.');
    expect(textOf(result)).not.toContain('confirmation_id');
    expect(result.structuredContent).toBeUndefined();
    expect(calls()).toEqual([]);
    expect(elicitInput).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { form: {} }, { form: {}, url: {} }])(
    'requires a form for elicitation %j even with a valid chat ID',
    async (elicitation) => {
      const { httpRequest, calls } = routes({
        [`DELETE ${TILESET}`]: { status: 204 }
      });
      const input = await requestConfirmation(chatTool({ httpRequest }));
      const tool = new DeleteTilesetTool({ httpRequest });
      const elicitInput = vi.fn().mockRejectedValue(new Error('Form failed'));
      tool.installTo(inApp(elicitInput, { elicitation }));

      const result = await tool.run(input, withToken);
      expect(elicitInput).toHaveBeenCalledTimes(1);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('Nothing was deleted.');
      expect(calls()).toEqual([]);
    }
  );

  it('issues no chat confirmation when the first call is cancelled', async () => {
    const { httpRequest, calls } = routes({});
    const tool = chatTool({ httpRequest });
    const controller = new AbortController();
    const mcpReq = { ...withToken.mcpReq, signal: controller.signal };
    const pending = tool.run({ tileset: 'trees' }, { ...withToken, mcpReq });
    controller.abort();

    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textOf(result)).not.toContain('confirmation_id');
    expect(calls()).toEqual([]);
  });

  it('preserves the chat confirmation if the second call is already cancelled', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 204 }
    });
    const tool = chatTool({ httpRequest });
    const input = await requestConfirmation(tool);
    const mcpReq = { ...withToken.mcpReq, signal: AbortSignal.abort() };
    expect((await tool.run(input, { ...withToken, mcpReq })).isError).toBe(
      true
    );
    expect(calls()).toEqual([]);
    expect((await tool.run(input, withToken)).isError).toBe(false);
    expect(calls()).toEqual([`DELETE ${TILESET}`]);
  });

  it.each([
    { action: 'accept', content: { confirm: false } },
    { action: 'decline' },
    { action: 'cancel' }
  ])(
    'does not offer a fallback after a negative answer (%j)',
    async (reply) => {
      const { httpRequest, calls } = routes({});
      const tool = new DeleteTilesetTool({ httpRequest });
      tool.installTo(inApp(async () => reply));

      const result = await tool.run({ tileset: 'trees' }, withToken);
      expect(calls()).toEqual([]);
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual({
        tileset: 'penny.trees',
        deleted: false
      });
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
    const result = await tool.run(
      { tileset: 'trees' },
      { ...withToken, mcpReq }
    );
    expect(elicitInput).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ signal })
    );
    expect(calls()).toEqual([]);
    expect(textOf(result)).toContain('Nothing was deleted');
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

  it.each([
    new TypeError('fetch failed'),
    new DOMException('Timed out', 'TimeoutError')
  ])('asks the caller to verify a confirmed DELETE after %s', async (error) => {
    const { httpRequest, mockHttpRequest, calls } = routes({});
    mockHttpRequest.mockRejectedValueOnce(error);
    const tool = chatTool({ httpRequest });
    const input = await requestConfirmation(tool);
    const result = await tool.run(input, withToken);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'unknown whether `penny.trees` was deleted'
    );
    expect(textOf(result)).toContain('get_tileset_tool before retrying');
    expect(mockHttpRequest.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect((await tool.run(input, withToken)).isError).toBe(true);
    expect(calls()).toEqual([`DELETE ${TILESET}`]);
  });

  it('reports an unknown outcome when DELETE retries end in a 503', async () => {
    const { httpRequest, calls } = routes({
      [`DELETE ${TILESET}`]: { status: 503, body: { message: 'Unavailable' } }
    });
    const pipeline = new HttpPipeline(httpRequest);
    pipeline.usePolicy(new RetryPolicy(1, 0));
    const tool = chatTool({
      httpRequest: pipeline.execute.bind(pipeline)
    });
    const input = await requestConfirmation(tool);
    const result = await tool.run(input, withToken);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('503: Unavailable');
    expect(textOf(result)).toContain(
      'unknown whether `penny.trees` was deleted'
    );
    expect(textOf(result)).toContain('get_tileset_tool before retrying');
    expect(calls()).toEqual([`DELETE ${TILESET}`, `DELETE ${TILESET}`]);
  });

  it('says when there is no such tileset', async () => {
    const { httpRequest } = routes({});
    const tool = new DeleteTilesetTool({ httpRequest });
    tool.installTo(inApp(approve));
    const result = await tool.run({ tileset: 'trees' }, withToken);
    expect(textOf(result)).toBe('No tileset `penny.trees`.');
  });

  it.each([
    { statuses: [429, 404], gone: false },
    { statuses: [429, 429, 404], gone: false },
    { statuses: [502, 404], gone: true },
    { statuses: [502, 429, 404], gone: true }
  ])(
    'reports a missing tileset as gone only after a 5xx ($statuses)',
    async ({ statuses, gone }) => {
      const { httpRequest, calls } = routes({
        [`DELETE ${TILESET}`]: statuses.map((status) => ({ status }))
      });
      const pipeline = new HttpPipeline(httpRequest);
      pipeline.usePolicy(new RetryPolicy(3, 0));
      const tool = new DeleteTilesetTool({
        httpRequest: pipeline.execute.bind(pipeline)
      });
      tool.installTo(inApp(approve));

      const result = await tool.run({ tileset: 'trees' }, withToken);
      expect(calls()).toEqual(statuses.map(() => `DELETE ${TILESET}`));
      if (!gone) {
        expect(result.isError).toBe(true);
        expect(textOf(result)).toBe('No tileset `penny.trees`.');
        return;
      }
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual({
        tileset: 'penny.trees',
        deleted: true
      });
      expect(textOf(result)).toContain('is gone');
    }
  );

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
