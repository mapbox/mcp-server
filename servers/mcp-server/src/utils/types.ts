// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { Span } from '@opentelemetry/api';

/**
 * Enhanced RequestInit with tracing context
 */
export interface TracedRequestInit extends RequestInit {
  /** A POST whose retry can't repeat its effect, such as one carrying a client-chosen id. */
  retrySafe?: boolean;
  /** Wait for a scheduled retry. Return false to keep the current response. */
  waitForRetry?: (response: Response, delayMs: number) => Promise<boolean>;
  tracingContext?: {
    parentSpan?: Span;
    sessionId?: string;
    userId?: string;
  };
}

/**
 * HttpRequest interface that includes tracing information
 */
export interface HttpRequest {
  (input: string | URL | Request, init?: TracedRequestInit): Promise<Response>;
}
