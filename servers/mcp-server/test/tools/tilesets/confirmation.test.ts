// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/client';
import {
  CLIENT_CAPABILITIES_META_KEY,
  InMemoryTransport,
  McpServer,
  PROTOCOL_VERSION_META_KEY
} from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { afterEach, expect, it, vi } from 'vitest';
import { DeleteTilesetTool } from '../../../src/tools/delete-tileset-tool/DeleteTilesetTool.js';
import { PublishTilesetTool } from '../../../src/tools/publish-tileset-tool/PublishTilesetTool.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import { routes, TILESET, token, withToken } from './tilesetRoutes.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// Exercise both SDK timers. A mocked elicitInput misses the outer tool call timing out first.
async function callWithApproval(
  tool: DeleteTilesetTool | PublishTilesetTool,
  approvalDelay: number
) {
  vi.useFakeTimers();
  vi.stubEnv('MAPBOX_ACCESS_TOKEN', token);
  const server = new McpServer({ name: 'server', version: '1.0.0' });
  tool.installTo(server);
  const client = new Client(
    { name: 'client', version: '1.0.0' },
    { capabilities: { elicitation: { form: {} } } }
  );
  client.setRequestHandler('elicitation/create', async () => {
    await new Promise((resolve) => setTimeout(resolve, approvalDelay));
    return { action: 'accept', content: { confirm: true } };
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(ct), server.connect(st)]);
    const pending = client.callTool({
      name: tool.name,
      arguments: { tileset: 'trees' }
    });
    await vi.advanceTimersByTimeAsync(45_000);
    const result = await pending;
    // Deliver any late approval and let the original client deadline pass.
    await vi.advanceTimersByTimeAsync(25_000);
    return result;
  } finally {
    await client.close();
    await server.close();
  }
}

it.each(['request', 'error body'])(
  'returns a warning if the DELETE %s stalls after approval',
  async (stall) => {
    const finish = Promise.withResolvers<void>();
    const httpRequest = vi.fn(async () => {
      if (stall === 'request') {
        await finish.promise;
        return new Response(null, { status: 204 });
      }
      const response = new Response(null, { status: 503 });
      vi.spyOn(response, 'json').mockReturnValue(finish.promise);
      return response;
    });
    // Node's AbortSignal.timeout uses a real timer. Leave only 1 ms on it.
    const result = await callWithApproval(
      new DeleteTilesetTool({ httpRequest }),
      44_999
    );
    finish.resolve();
    expect(httpRequest).toHaveBeenCalledOnce();
    expect(textOf(result)).toContain('get_tileset_tool before retrying');
    if (stall === 'error body') expect(textOf(result)).toContain('503');
  }
);

it('reports a form timeout without deleting or issuing a chat confirmation', async () => {
  const { httpRequest, calls } = routes({});
  const result = await callWithApproval(
    new DeleteTilesetTool({ httpRequest }),
    70_000
  );
  expect(textOf(result)).toContain('timed out');
  expect(textOf(result)).toContain('Nothing was deleted');
  expect(result.structuredContent).toBeUndefined();
  expect(calls()).toEqual([]);
});

const quote = { status: 'ready', cu: 12.5, id: 'a'.repeat(64) };

it('counts time spent quoting against the form timeout and returns the quote for chat approval', async () => {
  const { httpRequest, mockHttpRequest, calls } = routes({});
  mockHttpRequest.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    return Response.json(quote);
  });
  const result = await callWithApproval(
    new PublishTilesetTool({ httpRequest }),
    50_000
  );
  expect(textOf(result)).toContain('timed out');
  expect(result.structuredContent).toMatchObject({
    status: 'quoted',
    quote_id: quote.id
  });
  expect(calls()).not.toContain(`POST ${TILESET}/publish`);
});

it('uses the remaining call time for the billed POST after approval', async () => {
  const { httpRequest, mockHttpRequest, calls } = routes({});
  mockHttpRequest
    .mockResolvedValueOnce(Response.json(quote))
    .mockResolvedValueOnce(Response.json([]))
    .mockImplementationOnce((_, { signal }) =>
      sleep(60_000, undefined, { signal })
    );
  const result = await callWithApproval(
    new PublishTilesetTool({ httpRequest }),
    44_999
  );
  expect(calls()).toContain(`POST ${TILESET}/publish`);
  expect(textOf(result)).toContain('get_tileset_tool before publishing again');
});

it('uses per-request capabilities after serveStdio negotiates 2026-07-28', async () => {
  const { httpRequest, calls } = routes({
    [`DELETE ${TILESET}`]: { status: 204 }
  });
  const tool = new DeleteTilesetTool({ httpRequest });
  const server = new McpServer({ name: 'server', version: '1.0.0' });
  tool.installTo(server);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const handle = serveStdio(() => server, { transport: st });
  const client = new Client(
    { name: 'client', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' } }
  );
  vi.stubEnv('MAPBOX_ACCESS_TOKEN', token);
  try {
    await client.connect(ct);
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    const name = tool.name;
    const first = await client.callTool({
      name,
      arguments: { tileset: 'trees' }
    });
    const { confirmation_id } = structuredOf<{ confirmation_id: string }>(
      first
    );
    expect(confirmation_id).toEqual(expect.any(String));
    expect(calls()).toEqual([]);
    await client.callTool({
      name,
      arguments: { tileset: 'trees', confirmation_id }
    });
    expect(calls()).toEqual([`DELETE ${TILESET}`]);
  } finally {
    await client.close();
    await handle.close();
  }
});

it('ignores a claimed protocol revision on a server without negotiated capabilities', async () => {
  const { httpRequest } = routes({});
  const tool = new DeleteTilesetTool({ httpRequest });
  tool.installTo(new McpServer({ name: 'stateless', version: '1.0.0' }));
  const result = await tool.run(
    { tileset: 'trees' },
    {
      ...withToken,
      mcpReq: {
        ...withToken.mcpReq,
        envelope: {
          [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
          [CLIENT_CAPABILITIES_META_KEY]: {}
        }
      }
    }
  );
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
});
