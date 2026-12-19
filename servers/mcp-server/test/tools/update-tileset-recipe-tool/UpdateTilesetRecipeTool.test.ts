// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { setImmediate } from 'node:timers/promises';
import { describe, it, expect } from 'vitest';
import { UpdateTilesetRecipeTool } from '../../../src/tools/update-tileset-recipe-tool/UpdateTilesetRecipeTool.js';
import { HttpPipeline, RetryPolicy } from '../../../src/utils/httpPipeline.js';
import { textOf } from '../../utils/resultTestUtils.js';
import { TILESET, routes, withToken } from '../tilesets/tilesetRoutes.js';

const GET = `GET ${TILESET}/recipe`;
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

  it('omits the Workbench preview for a rasterarray recipe', async () => {
    const { httpRequest } = routes({ [PUT]: { status: 200 } });
    const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
      {
        tileset: 'trees',
        recipe: { version: 1, type: 'rasterarray', layers: {} }
      },
      withToken
    );
    expect(result.isError).toBe(false);
    expect(result.structuredContent).not.toHaveProperty(
      'workbench_url',
      expect.any(String)
    );
    expect(textOf(result)).not.toContain('Data Workbench');
  });

  it('reports an unknown outcome if the connection drops during the PUT', async () => {
    const { httpRequest, mockHttpRequest, calls } = routes({});
    mockHttpRequest.mockRejectedValueOnce(new TypeError('fetch failed'));
    const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      withToken
    );
    expect(calls()).toEqual([PUT]);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('fetch failed');
    expect(textOf(result)).toContain('unknown whether the change took effect');
    expect(textOf(result)).toContain('get_tileset_tool before retrying');
  });

  it('keeps the validation error if the deadline passes while reading its body', async () => {
    const { httpRequest, mockHttpRequest } = routes({});
    const reading = Promise.withResolvers<void>();
    const body = Promise.withResolvers<{ message: string }>();
    mockHttpRequest.mockResolvedValueOnce({
      status: 422,
      ok: false,
      headers: new Headers(),
      json: () => {
        reading.resolve();
        return body.promise;
      }
    });
    const controller = new AbortController();
    const mcpReq = { ...withToken.mcpReq, signal: controller.signal };
    const pending = new UpdateTilesetRecipeTool({ httpRequest }).run(
      { tileset: 'trees', layers: [{ datasource: 'trees' }] },
      { ...withToken, mcpReq }
    );
    await reading.promise;
    controller.abort(new DOMException('Timed out', 'TimeoutError'));
    await setImmediate();
    body.resolve({ message: 'Invalid layer' });
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('422: Invalid layer');
    expect(textOf(result)).not.toContain('unknown whether');
  });

  it.each([
    [502, 'Recipe service unavailable', true],
    [429, 'Too many requests', false]
  ] as const)(
    'keeps the %i response if the deadline expires during backoff',
    async (status, message, unknown) => {
      const { httpRequest, calls } = routes({
        [PUT]: { status, body: { message } }
      });
      const pipeline = new HttpPipeline(httpRequest);
      pipeline.usePolicy(new RetryPolicy(1, 1000));
      const tool = new UpdateTilesetRecipeTool({
        httpRequest: pipeline.execute.bind(pipeline)
      });
      const controller = new AbortController();
      const mcpReq = { ...withToken.mcpReq, signal: controller.signal };
      const result = tool.run(
        { tileset: 'trees', layers: [{ datasource: 'trees' }] },
        { ...withToken, mcpReq }
      );
      await setImmediate();
      controller.abort(new DOMException('Timed out', 'TimeoutError'));
      const text = textOf(await result);
      expect(text).toContain(`${status}: ${message}`);
      expect(text.includes('unknown whether the change took effect')).toBe(
        unknown
      );
      expect(text.includes('get_tileset_tool before retrying')).toBe(unknown);
      expect(calls()).toEqual([PUT]);
    }
  );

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
      expect(mockHttpRequest.mock.calls[0][1].signal).toBeInstanceOf(
        AbortSignal
      );
      expect(sent.layers.trees).toEqual(existing.layers.trees);
      expect(sent.layers.parks.source).toBe('mapbox://datasource/penny/parks');
    });

    const other = 'PUT /tilesets/v2/org.trees/recipe';
    const parks = { tileset: 'trees', layers: [{ datasource: 'parks' }] };
    const addRivers = {
      tileset: 'penny.trees',
      add: true,
      layers: [{ datasource: 'rivers' }]
    };

    function holdFirstWrite() {
      const saved = { recipe: {} };
      const api = routes({
        [GET]: { status: 200, body: saved },
        [PUT]: { status: 200 },
        [other]: { status: 200 }
      });
      const write = Promise.withResolvers<void>();
      api.mockHttpRequest.mockImplementationOnce(async (_, init) => {
        await write.promise;
        saved.recipe = JSON.parse(init.body);
        return Response.json(saved);
      });
      return { ...api, write };
    }

    it('refuses an overlapping add and keeps both layers on retry', async () => {
      const { httpRequest, calls, write } = holdFirstWrite();
      const tool = new UpdateTilesetRecipeTool({ httpRequest });
      const first = tool.run(parks, withToken);
      const refused = await tool.run(addRivers, withToken);
      const elsewhere = await tool.run(
        { ...parks, tileset: 'org.trees' },
        withToken
      );
      write.resolve();
      expect((await first).isError).toBe(false);
      const after = await tool.run(addRivers, withToken);

      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('is still running');
      expect(textOf(refused)).toContain('Nothing was written');
      expect(elsewhere.isError).toBe(false);
      expect(after.isError).toBe(false);
      expect(after.structuredContent).toMatchObject({
        recipe: {
          layers: {
            parks: { source: 'mapbox://datasource/penny/parks' },
            rivers: { source: 'mapbox://datasource/penny/rivers' }
          }
        }
      });
      expect(calls()).toEqual([PUT, other, GET, PUT]);
    });

    it.each(['AbortError', 'TimeoutError'])(
      'keeps the tileset busy until a PUT left behind by %s settles',
      async (reason) => {
        const { httpRequest, mockHttpRequest, calls, write } = holdFirstWrite();
        const controller = new AbortController();
        const mcpReq = { ...withToken.mcpReq, signal: controller.signal };
        const tool = new UpdateTilesetRecipeTool({ httpRequest });

        const first = tool.run(parks, { ...withToken, mcpReq });
        await setImmediate();
        controller.abort(new DOMException('Stopped', reason));
        const left = await first;
        const refused = await tool.run(addRivers, withToken);
        write.resolve();
        await setImmediate();
        const after = await tool.run(addRivers, withToken);

        expect(textOf(left)).toContain('unknown whether');
        expect(textOf(left)).toContain('get_tileset_tool');
        expect(mockHttpRequest.mock.calls[0][1].signal.aborted).toBe(false);
        expect(textOf(refused)).toContain('is still running');
        expect(after.isError).toBe(false);
        expect(calls()).toEqual([PUT, GET, PUT]);
      }
    );

    it('reports a timeout during the read without sending a write', async () => {
      const { httpRequest, mockHttpRequest, calls } = routes({});
      mockHttpRequest.mockRejectedValueOnce(
        new DOMException('Timed out', 'TimeoutError')
      );
      const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
        { tileset: 'trees', add: true, layers: [{ datasource: 'parks' }] },
        withToken
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('No recipe was written');
      expect(calls()).toEqual([GET]);
    });

    it('frees the tileset after a failed write', async () => {
      const { httpRequest, mockHttpRequest, calls } = routes({
        [GET]: { status: 200, body: { recipe: existing } },
        [PUT]: { status: 200 }
      });
      mockHttpRequest.mockRejectedValueOnce(new Error('connection lost'));
      const tool = new UpdateTilesetRecipeTool({ httpRequest });
      const input = { tileset: 'trees', layers: [{ datasource: 'parks' }] };

      const failed = await tool.run(input, withToken);
      const next = await tool.run({ ...input, add: true }, withToken);

      expect(failed.isError).toBe(true);
      expect(next.isError).toBe(false);
      expect(calls()).toEqual([PUT, GET, PUT]);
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
      expect(textOf(result)).toBe(
        '`penny.trees` already has a layer named trees. Give the new layer another name with layer.'
      );
      expect(calls()).toEqual([`GET ${TILESET}/recipe`]);
    });

    it('preserves the scope hint when reading the existing recipe is forbidden', async () => {
      const { httpRequest, calls } = routes({
        [GET]: { status: 403, body: { message: 'Forbidden' } }
      });
      const result = await new UpdateTilesetRecipeTool({ httpRequest }).run(
        { tileset: 'trees', add: true, layers: [{ datasource: 'parks' }] },
        withToken
      );
      expect(textOf(result)).toBe(
        'Reading the recipe of `penny.trees` failed: 403: Forbidden. This needs an access token with the tilesets:read and datasources:read scopes.'
      );
      expect(calls()).toEqual([GET]);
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
