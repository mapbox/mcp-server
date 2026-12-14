// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

// JWT with payload {"sub":"test","u":"testuser"} (base64)
const SK_TOKEN = 'sk.eyJzdWIiOiJ0ZXN0IiwidSI6InRlc3R1c2VyIn0.signature';

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { MapAppUIResource } from '../../../src/resources/ui-apps/MapAppUIResource.js';
import { __resetMapboxPublicTokenCache } from '../../../src/utils/mapboxPublicToken.js';
import { resourceTextOf } from '../../utils/resultTestUtils.js';
import type { HttpRequest } from '../../../src/utils/types.js';

const fakeTokenList = [
  {
    id: 'cktest123',
    usage: 'pk',
    default: true,
    token: 'pk.eyJ1IjoidGVzdHVzZXIifQ.fake-public-token',
    scopes: ['styles:read', 'styles:tiles', 'fonts:read']
  }
];

function makeOkJson(body: unknown): Partial<Response> {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

describe('MapAppUIResource', () => {
  beforeEach(() => {
    __resetMapboxPublicTokenCache();
    delete process.env.MAPBOX_PUBLIC_TOKEN;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('serves HTML at ui://mapbox/map-app/index.html with the mcp-app mime type', async () => {
    const httpRequest = vi.fn<HttpRequest>(async (input) => {
      const url = String(input);
      if (url.includes('tokens/v2/'))
        return makeOkJson(fakeTokenList) as Response;
      throw new Error(`Unexpected URL: ${url}`);
    });

    const resource = new MapAppUIResource({ httpRequest });

    const result = await resource.read('ui://mapbox/map-app/index.html', {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      http: { authInfo: { token: SK_TOKEN } as any }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    expect(result.contents).toHaveLength(1);
    const entry = result.contents[0];
    expect(entry.mimeType).toBe('text/html;profile=mcp-app');
    expect(entry.uri).toBe('ui://mapbox/map-app/index.html');
    const text = resourceTextOf(result);
    expect(typeof text).toBe('string');
    expect(text).toContain('pk.eyJ1IjoidGVzdHVzZXIifQ.fake-public-token');
    expect(text).toContain('mapbox-gl.js');

    const meta = (entry as { _meta?: unknown })._meta as
      | { ui?: { csp?: Record<string, string[]> } }
      | undefined;
    expect(meta?.ui?.csp).toEqual({
      connectDomains: ['https://api.mapbox.com', 'https://events.mapbox.com'],
      resourceDomains: ['https://api.mapbox.com', 'blob:'],
      workerDomains: ['blob:']
    });
  });

  it('still returns HTML when no token can be resolved', async () => {
    const httpRequest = vi.fn(
      async () => ({ ok: false, status: 403 }) as Response
    );

    const resource = new MapAppUIResource({ httpRequest });

    const result = await resource.read('ui://mapbox/map-app/index.html', {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      http: { authInfo: { token: SK_TOKEN } as any }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    expect(resourceTextOf(result)).toContain(
      'No Mapbox public token available'
    );
  });
});
