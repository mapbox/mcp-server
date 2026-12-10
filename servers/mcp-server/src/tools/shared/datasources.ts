// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';

/**
 * A Datasources API URL under the token's account, e.g.
 * `db/v1/datasources/{account}/{id}`. The account comes from the token's
 * unverified `u` claim, which only builds the path: the API itself checks
 * that the token may read it.
 */
export function datasourcesUrl(
  accessToken: string,
  path: string = ''
): URL | undefined {
  const account = getUserNameFromToken(accessToken);
  if (!account) return undefined;
  const url = new URL(
    `db/v1/datasources/${account}${path}`,
    MapboxApiBasedTool.mapboxApiEndpoint
  );
  url.searchParams.set('access_token', accessToken);
  return url;
}

/** Whether a datasource's detail shows any data: a datasource has no branches until its first upload. */
export function hasData(detail: { branches: unknown[] }): boolean {
  return detail.branches.length > 0;
}

/** The datasource IDs the Datasources API accepts. */
export const DATASOURCE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
