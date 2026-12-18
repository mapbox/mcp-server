// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type {
  ElicitRequestFormParams,
  McpServer,
  ServerContext
} from '@modelcontextprotocol/server';
import type { ToolExecutionContext } from '../../utils/tracing.js';

export type Confirmation = 'confirmed' | 'declined' | 'unavailable' | 'failed';

export function requestSignal({ extra }: ToolExecutionContext) {
  return (extra as ServerContext | undefined)?.mcpReq?.signal;
}

/**
 * Asks the user to confirm in the app, where the client supports elicitation. `unavailable` means the client
 * can't ask, `failed` that the prompt broke; neither is the user's answer.
 */
export async function confirmInApp(
  server: McpServer | null,
  message: string,
  action: string,
  signal?: AbortSignal
): Promise<Confirmation> {
  signal?.throwIfAborted();
  if (
    !server ||
    server.server.getClientCapabilities?.()?.elicitation === undefined
  ) {
    return 'unavailable';
  }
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
    const reply = await server.server.elicitInput(prompt, { signal });
    return reply.action === 'accept' && reply.content?.confirm === true
      ? 'confirmed'
      : 'declined';
  } catch {
    // A cancelled tool call must not fall back to asking for approval in chat.
    signal?.throwIfAborted();
    return 'failed';
  }
}
