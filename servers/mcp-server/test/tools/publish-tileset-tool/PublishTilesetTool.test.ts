// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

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
  it('only quotes without a quote_id, and asks for the user to agree', async () => {
    const { tool: t, calls, mockHttpRequest } = tool({ [QUOTE]: ready });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(calls()).toEqual([QUOTE, `GET ${TILESET}/jobs`]);
    expect(mockHttpRequest.mock.calls[0][1].retrySafe).toBe(true);
    expect(structuredOf<PublishTilesetOutput>(result)).toEqual({
      tileset: 'penny.trees',
      status: 'quoted',
      cu: 12.5,
      quote_id: QUOTE_ID,
      workbench_url:
        'https://console.mapbox.com/data-workbench/penny.trees/edit'
    });
    expect(textOf(result)).toContain('estimated at 12.5 CU');
    expect(textOf(result)).toContain('only once they agree');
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

  it('returns a running job when wait_seconds is 0', async () => {
    const { tool: t, sleep } = tool({
      [PUBLISH]: {
        status: 202,
        body: { message: 'Processing', jobId: 'job1' }
      },
      [JOB]: { status: 200, body: apiJob('processing') }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID, wait_seconds: 0 },
      withToken
    );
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
      'a publish still processing after a newer job was superseded',
      [apiJob('superseded', { id: 'job2' }), apiJob('processing')]
    ]
  ])('warns about %s', async (_, body) => {
    const { tool: t, mockHttpRequest } = tool({
      [QUOTE]: ready,
      [`GET ${TILESET}/jobs`]: { status: 200, body }
    });
    const result = await t.run({ tileset: 'trees' }, withToken);
    const url = new URL(mockHttpRequest.mock.calls[1][0]);
    expect(Number(url.searchParams.get('limit'))).toBeGreaterThan(1);
    expect(structuredOf<PublishTilesetOutput>(result).running_job_id).toBe(
      'job1'
    );
    expect(textOf(result)).toContain(
      'already running (job job1); publishing again is billed again'
    );
  });

  it.each([
    ['superseded', true],
    ['success', undefined]
  ] as const)(
    'checks a page of %s jobs in one request',
    async (stage, unknown) => {
      const { tool: t, calls } = tool({
        [QUOTE]: ready,
        [`GET ${TILESET}/jobs`]: {
          status: 200,
          body: [apiJob(stage)],
          headers: {
            link: `<https://api.mapbox.com${TILESET}/jobs?start=abc>; rel="next"`
          }
        }
      });
      const result = await t.run({ tileset: 'trees' }, withToken);
      expect(calls()).toEqual([QUOTE, `GET ${TILESET}/jobs`]);
      expect(
        structuredOf<PublishTilesetOutput>(result).running_job_unknown
      ).toBe(unknown);
    }
  );

  it('says when the publish had nothing to do', async () => {
    const { tool: t } = tool({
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

  it('reports a submitted job, not an error, when reading it fails', async () => {
    const { tool: t } = tool({
      [PUBLISH]: {
        status: 202,
        body: { message: 'Processing', jobId: 'job1' }
      },
      [JOB]: { status: 500, body: { message: 'oops' } }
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
  });

  it("keeps \"don't publish again\" when a job's status can't be read", async () => {
    const { tool: t, mockHttpRequest } = tool({
      [PUBLISH]: { status: 202, body: { message: 'Processing', jobId: 'job1' } }
    });
    mockHttpRequest.mockImplementationOnce(
      mockHttpRequest.getMockImplementation()!
    );
    mockHttpRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      json: async () => {
        throw new SyntaxError('Unexpected token');
      }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(result.isError).toBe(false);
    expect(textOf(result)).toContain("don't publish again");
  });

  it('sets the status from how the job ended', async () => {
    const { tool: t } = tool({
      [PUBLISH]: {
        status: 202,
        body: { message: 'Processing', jobId: 'job1' }
      },
      [JOB]: { status: 200, body: apiJob('failed', { errors: ['bad'] }) }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(structuredOf<PublishTilesetOutput>(result).status).toBe('failed');
  });

  it('treats an accepted publish naming no job as an unknown outcome', async () => {
    const { tool: t } = tool({
      [PUBLISH]: { status: 202, body: { message: 'Processing' } }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(textOf(result)).toContain("It's unknown whether publishing");
  });

  it('treats an accepted publish with an unreadable body as an unknown outcome', async () => {
    const { tool: t, mockHttpRequest } = tool({});
    mockHttpRequest.mockResolvedValueOnce({
      ok: true,
      status: 202,
      statusText: 'Accepted',
      headers: new Headers(),
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      }
    });
    const result = await t.run(
      { tileset: 'trees', quote_id: QUOTE_ID },
      withToken
    );
    expect(textOf(result)).toContain("It's unknown whether publishing");
  });

  it('says when it could not check for a running publish', async () => {
    const { tool: t } = tool({
      [QUOTE]: ready,
      [`GET ${TILESET}/jobs`]: { status: 500, body: { message: 'oops' } }
    });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(structuredOf<PublishTilesetOutput>(result).running_job_unknown).toBe(
      true
    );
    expect(textOf(result)).toContain("couldn't be checked whether a publish");
  });

  it('waits at least half a second between planning checks', async () => {
    const { tool: t, sleep } = tool({
      [QUOTE]: [{ status: 202, body: { status: 'planning' } }, ready]
    });
    await t.run({ tileset: 'trees' }, withToken);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it.each([
    ['an unexpected quote', { status: 'weird' }],
    ['an empty quote', null]
  ])('reports %s as an error that is safe to retry', async (_, body) => {
    const { tool: t } = tool({ [QUOTE]: { status: 200, body } });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(result.isError).toBe(true);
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

  it('treats a null or empty job id from an accepted publish as an unknown outcome', async () => {
    for (const body of [null, { jobId: '' }]) {
      const { tool: t } = tool({ [PUBLISH]: { status: 202, body } });
      const result = await t.run(
        { tileset: 'trees', quote_id: QUOTE_ID },
        withToken
      );
      expect(textOf(result)).toContain("It's unknown whether publishing");
    }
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
      expect(request.message).toContain(
        'You can see how the tileset will look before publishing in Data Workbench: https://console.mapbox.com/data-workbench/penny.trees/edit'
      );
      expect(calls()).toContain(PUBLISH);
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
      expect(app.elicitInput).toHaveBeenCalledWith(expect.anything(), {
        signal
      });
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

    it("doesn't wait on the job after the user confirms", async () => {
      const { tool: t, sleep } = tool({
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
      expect(structuredOf<PublishTilesetOutput>(result).status).toBe(
        'publishing'
      );
    });
  });

  it('points to Data Workbench to see the tileset before publishing', async () => {
    const { tool: t } = tool({ [QUOTE]: ready });
    const result = await t.run({ tileset: 'trees' }, withToken);
    expect(textOf(result)).toContain(
      'see how the tileset will look before publishing in Data Workbench: https://console.mapbox.com/data-workbench/penny.trees/edit'
    );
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
