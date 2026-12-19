// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { setTimeout as sleep } from 'node:timers/promises';
import type { HttpRequest } from '../../utils/types.js';
import { reasonOf } from './apiResults.js';
import { tilesetsErrorMessage } from './tilesets.js';

// A dispatched PUT or DELETE can outlive the caller. Give it its own deadline
// so a stalled PUT cannot block recipe updates indefinitely.
const MUTATION_TIMEOUT_MS = 90_000;

type MutationOutcome =
  | { status: 'written'; alreadyGone: boolean }
  | { status: 'rejected'; response: Response; message: string }
  | { status: 'not_sent'; reason: string }
  | { status: 'unknown'; reason: string; pending?: Promise<Response> };

/** Only race the caller's deadline against an outstanding network request.
 * Once the server responds, its status and error body determine the outcome. */
export async function mutateTileset(
  httpRequest: HttpRequest,
  url: URL,
  request: { method: 'PUT'; body: string } | { method: 'DELETE' },
  signal?: AbortSignal
): Promise<MutationOutcome> {
  if (signal?.aborted) {
    return { status: 'not_sent', reason: reasonOf(signal.reason) };
  }

  const timeout = AbortSignal.timeout(MUTATION_TIMEOUT_MS);
  const retryUntil = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let hadServerError = false;
  let waiting = false;
  const stopped = Promise.withResolvers<void>();
  const onAbort = () => {
    if (!waiting) stopped.resolve();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  let response: Response;
  try {
    const pending = httpRequest(url.toString(), {
      ...request,
      headers:
        request.method === 'PUT'
          ? { 'Content-Type': 'application/json' }
          : undefined,
      signal: timeout,
      async waitForRetry(last, delay) {
        hadServerError ||= last.status >= 500;
        waiting = true;
        try {
          await sleep(delay, undefined, { signal: retryUntil });
          return !retryUntil.aborted;
        } catch (error) {
          if (retryUntil.aborted) return false;
          throw error;
        } finally {
          waiting = false;
        }
      }
    });
    const result = await Promise.race([pending, stopped.promise]);
    if (!result) {
      return { status: 'unknown', reason: reasonOf(signal?.reason), pending };
    }
    response = result;
  } catch (error) {
    return { status: 'unknown', reason: reasonOf(error) };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  const alreadyGone =
    request.method === 'DELETE' && response.status === 404 && hadServerError;
  if (response.ok || alreadyGone) return { status: 'written', alreadyGone };
  const message = await tilesetsErrorMessage(response);
  // A refused retry cannot rule out an earlier write taking effect before a 5xx.
  if (response.status >= 500 || hadServerError) {
    return { status: 'unknown', reason: message };
  }
  return { status: 'rejected', response, message };
}
