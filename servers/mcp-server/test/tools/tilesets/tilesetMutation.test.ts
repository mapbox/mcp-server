// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { getEventListeners } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { mutateTileset } from '../../../src/tools/shared/tilesetMutation.js';
import { HttpPipeline, RetryPolicy } from '../../../src/utils/httpPipeline.js';

const tileset = new URL('https://example.com/tilesets/v2/penny.trees');
const recipe = new URL(`${tileset}/recipe`);
const put = { method: 'PUT', body: '{}' } as const;

describe('mutateTileset', () => {
  it('skips the PUT if the caller already cancelled', async () => {
    const request = vi.fn();
    const result = await mutateTileset(
      request,
      recipe,
      put,
      AbortSignal.abort()
    );
    expect(result.status).toBe('not_sent');
    expect(request).not.toHaveBeenCalled();
  });

  it('removes the caller listener as soon as the API responds', async () => {
    const { signal } = new AbortController();
    const request = vi.fn().mockResolvedValue(Response.json({}));
    const result = await mutateTileset(request, recipe, put, signal);
    expect(result.status).toBe('written');
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it.each([
    [put, 502, 429, 'unknown'],
    [{ method: 'DELETE' }, 503, 429, 'unknown'],
    [put, 502, 200, 'written'],
    [put, 429, 429, 'rejected']
  ] as const)(
    'classifies %o after %i then %i as %s',
    async (mutation, first, last, status) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: first }))
        .mockResolvedValueOnce(new Response(null, { status: last }));
      const pipeline = new HttpPipeline(request);
      pipeline.usePolicy(new RetryPolicy(1, 0));
      const outcome = await mutateTileset(
        pipeline.execute.bind(pipeline),
        mutation.method === 'PUT' ? recipe : tileset,
        mutation
      );
      expect(outcome.status).toBe(status);
      expect(request).toHaveBeenCalledTimes(2);
    }
  );

  it('stops further retries if the caller leaves during a second attempt', async () => {
    const started = Promise.withResolvers<void>();
    const second = Promise.withResolvers<Response>();
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockImplementationOnce(() => {
        started.resolve();
        return second.promise;
      });
    const pipeline = new HttpPipeline(request);
    pipeline.usePolicy(new RetryPolicy(3, 0));
    const controller = new AbortController();
    const result = mutateTileset(
      pipeline.execute.bind(pipeline),
      recipe,
      put,
      controller.signal
    );
    await started.promise;
    controller.abort();
    const outcome = await result;
    second.resolve(new Response(null, { status: 503 }));
    expect(outcome.status).toBe('unknown');
    if (outcome.status === 'unknown') {
      await expect(outcome.pending).resolves.toMatchObject({ status: 503 });
    }
    expect(request).toHaveBeenCalledTimes(2);
  });
});
