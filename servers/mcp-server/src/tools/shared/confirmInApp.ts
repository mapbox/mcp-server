// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import {
  SdkError,
  SdkErrorCode,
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
  { started, signal }: { started: number; signal?: AbortSignal }
): Promise<Confirmation> {
  signal?.throwIfAborted();
  // A server created per request can lose the capabilities sent during initialize.
  const capabilities = server?.server.getClientCapabilities?.();
  if (!server || !capabilities) return 'failed';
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
