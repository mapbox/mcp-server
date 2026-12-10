// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { McpServer } from '@modelcontextprotocol/server';

export type Confirmation = 'confirmed' | 'declined' | 'unavailable';

/**
 * Asks the user to confirm in the app, where the client supports elicitation. `unavailable`, also when the
 * prompt fails, leaves the model to ask in chat; only the user's own answer is `declined`.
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
    return 'unavailable';
  }
}
