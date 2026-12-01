// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { docCache, normalizeCacheKey } from '../../utils/docCache.js';
import { fetchDocContent } from '../../utils/docFetcher.js';
import { hasAccessToken, isDocsUrl } from '../../utils/docUrl.js';
import type { HttpRequest } from '../../utils/types.js';
import { BaseTool } from '../BaseTool.js';
import type { BatchGetDocumentsInput } from './BatchGetDocumentsTool.input.schema.js';
import { BatchGetDocumentsSchema } from './BatchGetDocumentsTool.input.schema.js';

type DocumentResult =
  | { url: string; content: string }
  | { url: string; error: string };

export class BatchGetDocumentsTool extends BaseTool<
  typeof BatchGetDocumentsSchema
> {
  name = 'batch_get_documents_tool';
  description =
    'Fetch the full content of multiple Mapbox documentation pages in a single call (max 20). More efficient than calling get_document_tool multiple times. Returns an array of results — failed pages include an error message rather than failing the whole batch.';
  readonly annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
    title: 'Batch Get Mapbox Documents Tool'
  };

  private httpRequest: HttpRequest;

  constructor(params: { httpRequest: HttpRequest }) {
    super({ inputSchema: BatchGetDocumentsSchema });
    this.httpRequest = params.httpRequest;
  }

  protected async execute(
    input: BatchGetDocumentsInput
  ): Promise<CallToolResult> {
    const invalidUrls = input.urls.filter((url) => !isDocsUrl(url));
    if (invalidUrls.length > 0) {
      return {
        content: [
          {
            type: 'text',
            text: `Invalid URLs: only https://docs.mapbox.com documentation URLs are supported. Invalid: ${invalidUrls.join(', ')}`
          }
        ],
        isError: true
      };
    }

    const tokenUrls = input.urls.filter(hasAccessToken);
    if (tokenUrls.length > 0) {
      return {
        content: [
          {
            type: 'text',
            text: `Invalid URLs: URLs must not contain access_token. Invalid: ${tokenUrls.join(', ')}`
          }
        ],
        isError: true
      };
    }

    // One in-flight fetch per unique normalized URL. Multiple input URLs that
    // normalize to the same key (e.g. cache-busting query params) share a
    // single HTTP request and a single buffered body.
    const inflightByKey = new Map<string, Promise<string>>();

    const fetchOne = (url: string): Promise<string> => {
      const cached = docCache.get(url);
      if (cached !== null) return Promise.resolve(cached);

      const key = normalizeCacheKey(url);
      const existing = inflightByKey.get(key);
      if (existing) return existing;

      const promise = (async () => {
        const content = await fetchDocContent(url, this.httpRequest);
        docCache.set(url, content);
        return content;
      })();

      inflightByKey.set(key, promise);
      return promise;
    };

    const results = await Promise.allSettled(
      input.urls.map(async (url): Promise<DocumentResult> => {
        const content = await fetchOne(url);
        return { url, content };
      })
    );

    const output: DocumentResult[] = results.map((result, i) => {
      if (result.status === 'fulfilled') {
        return result.value;
      }
      return {
        url: input.urls[i],
        error:
          result.reason instanceof Error
            ? result.reason.message
            : 'Unknown error'
      };
    });

    return {
      content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
      isError: false
    };
  }
}
