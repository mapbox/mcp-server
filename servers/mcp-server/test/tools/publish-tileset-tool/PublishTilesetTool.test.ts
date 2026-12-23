// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { McpServer } from '@modelcontextprotocol/server';
import { describe, it, expect, vi } from 'vitest';
import { PublishTilesetTool } from '../../../src/tools/publish-tileset-tool/PublishTilesetTool.js';
import type { PublishTilesetOutput } from '../../../src/tools/publish-tileset-tool/PublishTilesetTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import {
  TILESET,
  apiJob,
  routes,
  withToken
} from '../tilesets/tilesetRoutes.js';

const QUOTE = `POST ${TILESET}/quote`;
const PUBLISH = `POST ${TILESET}/publish`;
const JOB = `GET ${TILESET}/jobs/job1`;
const JOB_HISTORY_HINT = `Check publish jobs with GET ${TILESET}/jobs`;
const QUOTE_ID = 'a'.repeat(64);
const ready = {
  status: 200,
  body: { status: 'ready', cu: 12.5, id: QUOTE_ID }
};

function tool(table: Parameters<typeof routes>[0]) {
  const api = routes(table);
  const sleep = vi.fn(async () => {});
  return {
    ...api,
    sleep,
    tool: new PublishTilesetTool({ httpRequest: api.httpRequest, sleep })
  };
}

describe('PublishTilesetTool', () => {
  it.each([
    { reason: 'unknown capabilities', capabilities: undefined },
    { reason: 'no form support', capabilities: {} }
  ])('quotes for chat approval with $reason', async ({ capabilities }) => {
    const { tool: t, calls, mockHttpRequest } = tool({ [QUOTE]: ready });
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    vi.spyOn(server.server, 'getClientCapabilities').mockReturnValue(
      capabilities
    );
    const elicit = vi.spyOn(server.server, 'elicitInput');
    t.installTo(server);

    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(elicit).not.toHaveBeenCalled();
    expect(calls()).not.toContain(PUBLISH);
    expect(mockHttpRequest.mock.calls[0][1].retrySafe).toBe(true);
    expect(structuredOf<PublishTilesetOutput>(result)).toEqual({
      tileset: 'penny.trees',
      status: 'quoted',
      cu: 12.5,
      quote_id: QUOTE_ID
    });
    expect(textOf(result)).toContain('estimated at 12.5 CU');
    expect(textOf(result)).toContain('only once they agree');
  });

  it('passes an incremental quote ID back unchanged', async () => {
    const id = `${QUOTE_ID}.previous_job-1`;
    const { tool: t, mockHttpRequest } = tool({
      [QUOTE]: { status: 200, body: { ...ready.body, id } },
      [PUBLISH]: { status: 202, body: { jobId: 'job1' } },
      [JOB]: { status: 200, body: apiJob('success') }
    });
    const quote = await t.run({ tileset: 'trees' }, withToken);
    const { quote_id } = structuredOf<PublishTilesetOutput>(quote);
    expect(quote_id).toBe(id);
    const result = await t.run({ tileset: 'trees', quote_id }, withToken);
    expect(result.isError).toBe(false);
    expect(mockHttpRequest).toHaveBeenCalledWith(
      expect.stringContaining(`${TILESET}/publish?`),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'If-Match': `"${id}"` })
      })
    );
  });

  it('waits out quote planning within the call', async () => {
    const { tool: t, sleep } = tool({
      [QUOTE]: [
        { status: 202, body: { status: 'planning', retry_after_ms: 2000 } },
        ready
      ]
    });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe('quoted');
  });

  it('returns planning when the quote would outlast the call', async () => {
    const { tool: t, sleep } = tool({
      [QUOTE]: {
        status: 202,
        body: { status: 'planning', retry_after_ms: 60_000 }
      }
    });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(sleep).not.toHaveBeenCalled();
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe('planning');
  });

  it('says when maps already show the recipe', async () => {
    const { tool: t } = tool({
      [QUOTE]: {
        status: 200,
        body: { status: 'no_work', cu: 0, message: 'nothing' }
      }
    });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe('no_work');
  });

  it('skips the billed POST for a cancelled chat approval', async () => {
    const { tool: t, calls } = tool({
      [PUBLISH]: { status: 202, body: { jobId: 'job1' } }
    });
    const mcpReq = { ...withToken.mcpReq, signal: AbortSignal.abort() };
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      { ...withToken, mcpReq }
    );
    expect(calls()).toEqual([]);
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain('unknown whether');
  });

  it('publishes with the quote and waits for the job', async () => {
    const {
      tool: t,
      calls,
      mockHttpRequest
    } = tool({
      [PUBLISH]: {
        status: 202,
        body: { message: 'Processing', jobId: 'job1' }
      },
      [JOB]: [
        { status: 200, body: apiJob('queued') },
        { status: 200, body: apiJob('success', { cu: 12.1 }) }
      ]
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID, wait_seconds: 30 },
      withToken
    );
    expect(calls()).toEqual([PUBLISH, JOB, JOB]);
    const init = mockHttpRequest.mock.calls[0][1];
    expect(init.headers['If-Match']).toBe(`"${QUOTE_ID}"`);
    expect(init.retrySafe).toBeUndefined();
    expect(result.isError).toBe(false);
    expect(structuredOf<PublishTilesetOutput>(result).job).toMatchObject({
      stage: 'success',
      cu: 12.1,
      version: 'v2'
    });
    expect(textOf(result)).toContain(
      'Job job1 published version v2 of `penny.trees`. It used 12.1 CU.'
    );
  });

  it('checks the job once after chat approval with wait_seconds set to 0', async () => {
    const {
      tool: t,
      sleep,
      calls
    } = tool({
      [PUBLISH]: { status: 202, body: { jobId: 'job1' } },
      [JOB]: [
        { status: 200, body: apiJob('processing') },
        { status: 200, body: apiJob('success') }
      ]
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID, wait_seconds: 0 },
      withToken
    );
    expect(calls()).toEqual([PUBLISH, JOB]);
    expect(sleep).not.toHaveBeenCalled();
    expect(textOf(result)).toContain('get_tileset_job_tool and job_id job1');
  });

  it('reports a failed job as an error', async () => {
    const { tool: t } = tool({
      [PUBLISH]: {
        status: 202,
        body: { message: 'Processing', jobId: 'job1' }
      },
      [JOB]: {
        status: 200,
        body: apiJob('failed', { errors: ['source too large'] })
      }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('failed: source too large');
    expect(textOf(result)).not.toContain('previous version');
  });

  it('publishes nothing on a stale quote', async () => {
    const { tool: t } = tool({
      [PUBLISH]: { status: 412, body: { message: 'stale' } }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Nothing was published');
  });

  it("warns against publishing twice when it's unknown whether a publish started", async () => {
    const { tool: t, mockHttpRequest } = tool({});
    mockHttpRequest.mockRejectedValueOnce(new Error('socket hang up'));
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(textOf(result)).toContain("It's unknown whether publishing");
    expect(textOf(result)).toContain('billed twice');
  });

  it.each([
    ['a queued publish', [apiJob('queued')]],
    [
      'a queued publish followed by a superseded job on the last page',
      [apiJob('queued'), apiJob('superseded', { id: 'older' })]
    ],
    [
      'a publish still processing after a newer job was superseded',
      [apiJob('superseded', { id: 'job2' }), apiJob('processing')]
    ],
    [
      'a processing job behind a queued job and a superseded one',
      [
        apiJob('queued', { id: 'job3' }),
        apiJob('superseded', { id: 'job2' }),
        apiJob('processing')
      ]
    ]
  ])('warns about %s', async (_, body) => {
    const { tool: t } = tool({
      [QUOTE]: ready,
      [`GET ${TILESET}/jobs`]: { status: 200, body }
    });
    const result = await t.run({ tileset: 'trees' }, withToken);
    const output = structuredOf<PublishTilesetOutput>(result);
    expect(output.running_job_id).toBe('job1');
    expect(output.running_job_unknown).toBeUndefined();
    expect(textOf(result)).toContain(
      'already running (job job1). Publishing again may incur additional charges'
    );
  });

  it.each([
    [['superseded'], true, undefined],
    [[...Array<string>(9).fill('success'), 'superseded'], undefined, undefined],
    [['complete', 'superseded'], undefined, undefined],
    [['failed', 'superseded'], undefined, undefined],
    [['queued', 'success', 'superseded'], undefined, 'job1'],
    [['processing', 'superseded'], true, 'job1'],
    [['queued', 'superseded'], true, 'job1'],
    [['superseded', 'queued', 'superseded'], true, 'job2'],
    [['queued', 'superseded', 'processing'], true, 'job3'],
    [['superseded', 'processing'], true, 'job2'],
    [['queued'], undefined, 'job1'],
    [['success'], undefined, undefined]
  ] as const)(
    'checks one page of %j publish jobs',
    async (stages, unknown, runningId) => {
      const { tool: t, calls } = tool({
        [QUOTE]: ready,
        [`GET ${TILESET}/jobs`]: {
          status: 200,
          body: stages.map((stage, index) =>
            apiJob(stage, { id: `job${index + 1}` })
          ),
          headers: {
            link: `<${TILESET}/jobs?start=abc>; rel="next"`
          }
        }
      });
      const result = await t.run({ tileset: 'trees' }, withToken);
      expect(calls()).toEqual([QUOTE, `GET ${TILESET}/jobs`]);
      const output = structuredOf<PublishTilesetOutput>(result);
      expect(output.running_job_id).toBe(runningId);
      expect(output.running_job_unknown).toBe(unknown);
      if (unknown) {
        expect(textOf(result)).toContain(JOB_HISTORY_HINT);
      } else {
        expect(textOf(result)).not.toContain(JOB_HISTORY_HINT);
      }
      if (runningId)
        expect(textOf(result)).toContain(`already running (job ${runningId})`);
      if (unknown && runningId)
        expect(textOf(result)).toContain(
          'An older publish may still be running'
        );
    }
  );

  it.each(['rel="prev"', 'rel="prev"; x-rel="next"', 'rel=next-page'])(
    'ignores links without a next relation (%s)',
    async (relation) => {
      const { tool: t } = tool({
        [QUOTE]: ready,
        [`GET ${TILESET}/jobs`]: {
          status: 200,
          body: [apiJob('superseded')],
          headers: {
            link: `<https://api.mapbox.com${TILESET}/jobs?start=abc>; ${relation}`
          }
        }
      });
      const result = await t.run({ tileset: 'trees' }, withToken);
      const output = structuredOf<PublishTilesetOutput>(result);
      expect(output.running_job_unknown).toBeUndefined();
      expect(textOf(result)).not.toContain(JOB_HISTORY_HINT);
    }
  );

  it('says when a chat-approved publish has no work', async () => {
    const { tool: t, calls } = tool({
      [PUBLISH]: {
        status: 200,
        body: { message: 'Nothing', jobId: null, version: 'v1' }
      }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe('no_work');
    expect(textOf(result)).toContain('maps already show version v1');
    expect(calls()).toEqual([PUBLISH]);
  });

  it('omits the version when the API returns no job and no version', async () => {
    const { tool: t } = tool({
      [PUBLISH]: { status: 200, body: { jobId: null } }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe('no_work');
    expect(textOf(result)).toContain('maps already show `penny.trees`');
    expect(textOf(result)).not.toContain('undefined');
  });

  it('treats a gateway error as an unknown outcome, but a 503 as nothing published', async () => {
    const gateway = tool({
      [PUBLISH]: { status: 502, body: { message: 'Bad Gateway' } }
    });
    expect(
      textOf(
        await gateway.tool.run(
          { tileset: 'trees', quote_id: QUOTE_ID },
          withToken
        )
      )
    ).toContain("It's unknown whether publishing");
    const unavailable = tool({
      [PUBLISH]: { status: 503, body: { message: 'Try again shortly' } }
    });
    expect(
      textOf(
        await unavailable.tool.run(
          { tileset: 'trees', quote_id: QUOTE_ID },
          withToken
        )
      )
    ).toContain(
      "Nothing was published: `penny.trees` couldn't be published right now"
    );
  });

  it.each([
    ['a server error', Response.json({ message: 'oops' }, { status: 500 })],
    ['invalid JSON', new Response('bad JSON')]
  ] as const)(
    'keeps the job ID when the status check returns %s',
    async (_, response) => {
      const { httpRequest } = routes({
        [PUBLISH]: { status: 202, body: { jobId: 'job1' } }
      });
      const t = new PublishTilesetTool({
        httpRequest: async (url, init) =>
          new URL(String(url)).pathname === `${TILESET}/jobs/job1`
            ? response
            : httpRequest(url, init)
      });
      const result = await t.run(
        { tileset: 'trees', quote_id: QUOTE_ID },
        withToken
      );
      expect(result.isError).toBe(false);
      expect(structuredOf<PublishTilesetOutput>(result)).toMatchObject({
        status: 'publishing',
        job_id: 'job1'
      });
      expect(textOf(result)).toContain("don't publish again");
    }
  );

  it.each([
    ['failed', 'failed'],
    ['superseded', 'superseded'],
    ['success', 'published'],
    ['complete', 'published']
  ])('reports a %s job as %s', async (stage, status) => {
    const { tool: t } = tool({
      [PUBLISH]: { status: 202, body: { jobId: 'job1' } },
      [JOB]: { status: 200, body: apiJob(stage) }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe(status);
    expect(result.isError).toBe(stage === 'failed');
  });

  it.each(['', 'null', '{}', '{"jobId":null}', '{"jobId":""}'])(
    'reports an unknown outcome for a 202 publish response with body %j',
    async (body) => {
      const { tool: t, calls, mockHttpRequest } = tool({});
      mockHttpRequest.mockResolvedValueOnce(
        new Response(body, { status: 202 })
      );
      const result = await t.run(
        { tileset: 'trees', quote_id: QUOTE_ID },
        withToken
      );
      expect(calls()).toEqual([PUBLISH]);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("It's unknown whether publishing");
      expect(textOf(result)).toContain('get_tileset_tool');
    }
  );

  it.each([403, 500])(
    'warns when the jobs check returns %i',
    async (status) => {
      const { tool: t } = tool({
        [QUOTE]: ready,
        [`GET ${TILESET}/jobs`]: { status, body: { message: 'oops' } }
      });
      const result = await t.run({ tileset: 'trees' }, withToken);
      expect(
        structuredOf<PublishTilesetOutput>(result).running_job_unknown
      ).toBe(true);
      expect(textOf(result)).toContain("couldn't be checked whether a publish");
      expect(textOf(result)).toContain(JOB_HISTORY_HINT);
      expect(
        textOf(result).includes('tilesets:read and datasources:read scopes')
      ).toBe(status === 403);
    }
  );

  it('waits at least half a second between planning checks', async () => {
    const { tool: t, sleep } = tool({
      [QUOTE]: [{ status: 202, body: { status: 'planning' } }, ready]
    });
    await t.run({ tileset: 'trees' }, withToken);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it.each([
    ['an unexpected quote', { status: 'weird' }],
    ['an empty quote', null],
    ['a malformed quote ID', { ...ready.body, id: 'nope' }],
    ['a non-string quote ID', { ...ready.body, id: [QUOTE_ID] }]
  ])('reports %s as an error that is safe to retry', async (_, body) => {
    const { tool: t, calls } = tool({ [QUOTE]: { status: 200, body } });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(result.isError).toBe(true);
    expect(calls()).toEqual([QUOTE]);
    expect(textOf(result)).toContain('Nothing was published; call again');
  });

  it('ignores a non-numeric retry_after_ms', async () => {
    const { tool: t, sleep } = tool({
      [QUOTE]: [
        { status: 202, body: { status: 'planning', retry_after_ms: 'soon' } },
        ready
      ]
    });
    await t.run({ tileset: 'trees' }, withToken);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it('asks to quote again after a dropped quote request', async () => {
    const { tool: t, mockHttpRequest } = tool({});
    mockHttpRequest.mockRejectedValueOnce(new Error('socket hang up'));
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Nothing was published; call again');
  });

  describe('where the app can ask the user', () => {
    function appAsking(reply: () => Promise<unknown>) {
      const elicitInput = vi.fn((_request: { message: string }) => reply());
      return {
        elicitInput,
        server: {
          server: {
            getClientCapabilities: () => ({ elicitation: { form: {} } }),
            elicitInput,
            sendLoggingMessage: vi.fn()
          },
          registerTool: vi.fn()
        } as unknown as Parameters<PublishTilesetTool['installTo']>[0]
      };
    }

    it('does not ask for approval if the returned quote ID is invalid', async () => {
      const { tool: t, calls } = tool({
        [QUOTE]: { status: 200, body: { ...ready.body, id: `${QUOTE_ID}.` } }
      });
      const app = appAsking(async () => ({
        action: 'accept',
        content: { confirm: true }
      }));
      t.installTo(app.server);
      const result = await t.run({ tileset: 'trees' }, withToken);
      expect(result.isError).toBe(true);
      expect(app.elicitInput).not.toHaveBeenCalled();
      expect(calls()).toEqual([QUOTE]);
    });

    it('shows both the queued job and the older publish warning before approval', async () => {
      const { tool: t, calls } = tool({
        [QUOTE]: ready,
        [`GET ${TILESET}/jobs`]: {
          status: 200,
          body: [apiJob('queued', { id: 'Q' }), apiJob('superseded')],
          headers: {
            link: `<https://api.mapbox.com${TILESET}/jobs?start=abc>; rel="next"`
          }
        }
      });
      const app = appAsking(async () => ({ action: 'decline' }));
      t.installTo(app.server);
      await t.run({ tileset: 'trees' }, withToken);
      const [request] = app.elicitInput.mock.calls[0]!;
      expect(request.message).toContain('already running (job Q)');
      expect(request.message).toContain(
        'An older publish may still be running'
      );
      expect(request.message).toContain(JOB_HISTORY_HINT);
      expect(calls()).not.toContain(PUBLISH);
    });

    it('publishes in one call once the user agrees to the cost', async () => {
      const { tool: t, calls } = tool({
        [QUOTE]: ready,
        [PUBLISH]: {
          status: 202,
          body: { message: 'Processing', jobId: 'job1' }
        },
        [JOB]: { status: 200, body: apiJob('success') }
      });
      const app = appAsking(async () => ({
        action: 'accept',
        content: { confirm: true }
      }));
      t.installTo(app.server);

      const result = await t.run({ tileset: 'trees' }, withToken);

      const [request] = app.elicitInput.mock.calls[0]!;
      expect(request.message).toContain('estimated at 12.5 CU');
      expect(request.message).toContain('https://www.mapbox.com/pricing#data');
      expect(calls()).toEqual([QUOTE, `GET ${TILESET}/jobs`, PUBLISH, JOB]);
      expect(structuredOf<PublishTilesetOutput>(result).status).toBe(
        'published'
      );
    });

    it.each([
      [
        'declines',
        async () => ({ action: 'accept', content: { confirm: false } })
      ],
      ['cancels', async () => ({ action: 'cancel' })]
    ])('publishes nothing when the user %s', async (_, reply) => {
      const { tool: t, calls } = tool({ [QUOTE]: ready });
      t.installTo(appAsking(reply).server);

      const result = await t.run({ tileset: 'trees' }, withToken);

      expect(calls()).not.toContain(PUBLISH);
      expect(structuredOf<PublishTilesetOutput>(result).status).toBe(
        'declined'
      );
    });

    it('ignores a late approval after the tool call is cancelled', async () => {
      const { tool: t, calls } = tool({ [QUOTE]: ready });
      const controller = new AbortController();
      const { signal } = controller;
      const app = appAsking(async () => {
        controller.abort();
        return { action: 'accept', content: { confirm: true } };
      });
      t.installTo(app.server);

      const mcpReq = { ...withToken.mcpReq, signal };
      await t.run({ tileset: 'trees' }, { ...withToken, mcpReq });
      expect(app.elicitInput).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ signal })
      );
      expect(calls()).not.toContain(PUBLISH);
    });

    it('falls back to asking in chat when the prompt fails', async () => {
      const { tool: t, calls } = tool({ [QUOTE]: ready });
      t.installTo(
        appAsking(async () => {
          throw new Error('elicitation failed');
        }).server
      );

      const result = await t.run({ tileset: 'trees' }, withToken);

      expect(calls()).not.toContain(PUBLISH);
      expect(structuredOf<PublishTilesetOutput>(result)).toMatchObject({
        status: 'quoted',
        quote_id: QUOTE_ID
      });
    });

    it('checks the job once after in-app approval even with a longer wait', async () => {
      const {
        tool: t,
        sleep,
        calls
      } = tool({
        [QUOTE]: ready,
        [PUBLISH]: {
          status: 202,
          body: { message: 'Processing', jobId: 'job1' }
        },
        [JOB]: { status: 200, body: apiJob('queued') }
      });
      t.installTo(
        appAsking(async () => ({
          action: 'accept',
          content: { confirm: true }
        })).server
      );

      const result = await t.run(
        { tileset: 'trees', wait_seconds: 30 },
        withToken
      );

      expect(sleep).not.toHaveBeenCalled();
      expect(calls().filter((call) => call === JOB)).toHaveLength(1);
      expect(structuredOf<PublishTilesetOutput>(result).status).toBe(
        'publishing'
      );
    });
  });

  it('gives the pricing page with a quote', async () => {
    const { tool: t } = tool({ [QUOTE]: ready });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(textOf(result)).toContain('Show the quoted estimate in CU');
    expect(textOf(result)).toContain(
      "charges depend on the account's pricing plan"
    );
    expect(textOf(result)).not.toContain('billed per CU');
    expect(textOf(result)).toContain(
      'https://console.mapbox.com/account/statistics/'
    );
    expect(textOf(result)).toContain('https://www.mapbox.com/pricing#data');
  });

  it('rejects a malformed quote_id', async () => {
    const { tool: t, mockHttpRequest } = tool({});
    const result = await t.run(
      { tileset: 'trees', quote_id: 'nope' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });
});
