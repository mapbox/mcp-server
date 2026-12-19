// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

/** Maximum wait_seconds for polling. Also used as the request budget for tileset operations. */
export const MAX_WAIT_SECONDS = 45;

/** Allow the final status read to finish up to 50 seconds from the start of the current budget. */
export const READ_CUTOFF_MS = 50_000;

/** Aborts a request once the call has run `ms`. */
export function budget(started: number, ms: number): AbortSignal {
  return AbortSignal.timeout(Math.max(started + ms - Date.now(), 0));
}

export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));
