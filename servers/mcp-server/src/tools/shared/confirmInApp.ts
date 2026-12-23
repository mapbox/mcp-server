// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import {
  CLIENT_CAPABILITIES_META_KEY,
  SdkError,
  SdkErrorCode,
  type ClientCapabilities,
  type ElicitRequestFormParams,
  type McpServer,
  type ServerContext
} from '@modelcontextprotocol/server';
import type { ToolExecutionContext } from '../../utils/tracing.js';
import { MAX_WAIT_SECONDS } from './callBudget.js';

type Confirmation =
  | 'confirmed'
  | 'declined'
  | 'unavailable'
  | 'timed_out'
  | 'failed';

export function requestSignal({ extra }: ToolExecutionContext) {
  return (extra as ServerContext | undefined)?.mcpReq?.signal;
}

/**
 * Delete allows chat approval only for `unavailable` (known lack of form support).
 * Publish also allows it for `failed` and `timed_out`.
 */
export async function confirmInApp(
  server: McpServer | null,
  message: string,
  action: string,
  call: {
    started: number;
    signal?: AbortSignal;
    extra?: ToolExecutionContext['extra'];
  }
): Promise<Confirmation> {
  const { started, signal, extra } = call;
  signal?.throwIfAborted();
  if (!server) return 'failed';
  // serveStdio gets capabilities per request on 2026-07-28. Legacy callers
  // can also supply envelope keys, so check the negotiated revision first.
  const envelope:
    | { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities }
    | undefined = (extra as ServerContext | undefined)?.mcpReq?.envelope;
  const capabilities =
    server.server.getNegotiatedProtocolVersion?.() === '2026-07-28'
      ? envelope?.[CLIENT_CAPABILITIES_META_KEY]
      : server.server.getClientCapabilities?.();
  if (!capabilities) return 'failed';
  // A bare elicitation object implies form support, even on per-request clients.
  const { elicitation } = capabilities;
  if (!elicitation || (elicitation.url && !elicitation.form))
    return 'unavailable';
  // The client's tool-call timer keeps running while the form is open.
  const deadline = started + MAX_WAIT_SECONDS * 1000;
  const timeout = deadline - Date.now();
  if (timeout <= 0) return 'timed_out';
  try {
    const prompt: ElicitRequestFormParams = {
      mode: 'form',
      message,
      requestedSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', title: action, default: false }
        },
        required: ['confirm']
      }
    };
    const reply = await server.server.elicitInput(prompt, { signal, timeout });
    if (reply.action !== 'accept' || reply.content?.confirm !== true)
      return 'declined';
    return Date.now() < deadline ? 'confirmed' : 'timed_out';
  } catch (error) {
    // A cancelled tool call must not fall back to asking for approval in chat.
    signal?.throwIfAborted();
    if (
      (error instanceof SdkError &&
        error.code === SdkErrorCode.RequestTimeout) ||
      (error instanceof Error && error.name === 'TimeoutError')
    ) {
      return 'timed_out';
    }
    return 'failed';
  }
}
