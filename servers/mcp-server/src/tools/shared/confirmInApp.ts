// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { McpServer } from '@modelcontextprotocol/server';

export type Confirmation = 'confirmed' | 'declined' | 'unavailable' | 'failed';

/**
 * Asks the user to confirm in the app, where the client supports elicitation. `unavailable` means the client
 * can't ask, `failed` that the prompt broke; neither is the user's answer.
 */
export async function confirmInApp(
  server: McpServer | null,
  message: string,
  action: string
): Promise<Confirmation> {
  if (
    !server ||
    server.server.getClientCapabilities?.()?.elicitation === undefined
  ) {
    return 'unavailable';
  }
  try {
    const reply = await server.server.elicitInput({
      mode: 'form',
      message,
      requestedSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', title: action, default: false }
        },
        required: ['confirm']
      }
    });
    return reply.action === 'accept' && reply.content?.confirm === true
      ? 'confirmed'
      : 'declined';
  } catch {
    return 'failed';
  }
}
