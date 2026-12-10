// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

/** The longest a tool call runs before returning, under the MCP SDK's 60 s default request timeout. */
export const MAX_WAIT_SECONDS = 45;

/** When a status read still running is given up, so the call returns before the client times out. */
export const READ_CUTOFF_MS = 50_000;

/** Aborts a request once the call has run `ms`. */
export function budget(started: number, ms: number): AbortSignal {
  return AbortSignal.timeout(Math.max(started + ms - Date.now(), 0));
}

export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));
