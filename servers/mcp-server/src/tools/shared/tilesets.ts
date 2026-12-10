// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';
import { errorResult, trimPeriod } from './apiResults.js';

export const LIST_SCOPE = 'tilesets:list';
export const READ_SCOPES = 'tilesets:read and datasources:read';
export const WRITE_SCOPES = 'tilesets:write and datasources:read';

export const TilesetSchema = z
  .string()
  .regex(
    /^(?:[a-zA-Z0-9-]{1,32}\.)?[a-zA-Z0-9_-]{1,32}$/,
    'Give the tileset ID, such as trails or account.trails.'
  )
  .describe(
    "The tileset: its ID within the user's account, such as trails, or the full account.trails."
  );

export function fullTilesetId(
  accessToken: string,
  tileset: string
): string | undefined {
  if (tileset.includes('.')) return tileset;
  const account = getUserNameFromToken(accessToken);
  return account ? `${account}.${tileset}` : undefined;
}

/** Where the user edits features and the recipe, previews changes and publishes; production only. */
export function workbenchUrl(tileset: string): string | undefined {
  return new URL(MapboxApiBasedTool.mapboxApiEndpoint).host === 'api.mapbox.com'
    ? `https://console.mapbox.com/data-workbench/${tileset}/edit`
    : undefined;
}

export const workbenchHint = (tileset: string): string => {
  const url = workbenchUrl(tileset);
  return url
    ? ` To see how it looks, edit its features or recipe, and publish, open it in Data Workbench: ${url}`
    : '';
};

export function noTileset(id: string): CallToolResult {
  return errorResult(`No tileset \`${id}\`.`);
}

export function tilesetsUrl(accessToken: string, path: string): URL {
  const url = new URL(
    `tilesets/v2/${path}`,
    MapboxApiBasedTool.mapboxApiEndpoint
  );
  url.searchParams.set('access_token', accessToken);
  return url;
}

export async function tilesetsErrorMessage(
  response: Response
): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: string;
      errors?: string[];
    };
    if (body.message) {
      const problems = body.errors?.length
        ? `: ${body.errors.map(trimPeriod).join('; ')}`
        : '';
      return `${response.status}: ${trimPeriod(body.message)}${problems}`;
    }
  } catch {
    // Not JSON: the status line is all there is.
  }
  return `${response.status}: ${response.statusText}`;
}

interface Tag {
  version: string;
}

export interface ApiTileset {
  tilesetId: string;
  name?: string;
  type: string;
  visibility: string;
  modified: string;
  tags?: { preview?: Tag; latest?: Tag };
}

export const TilesetSummarySchema = z.object({
  id: z.string().describe('The full tileset ID, account.id'),
  name: z.string().optional(),
  type: z.string().describe('vector, raster or rasterarray'),
  visibility: z.string().describe('public or private'),
  modified: z.string(),
  workbench_url: z
    .string()
    .optional()
    .describe(
      'The tileset in Data Workbench, where the user can preview, edit and publish it'
    ),
  published_version: z
    .string()
    .optional()
    .describe('The version maps show; absent until the first publish'),
  unpublished_changes: z
    .boolean()
    .describe(
      "Whether the recipe changed since the last publish, so maps don't show it yet. Changes to its datasources show up only in a publish quote."
    )
});

export type TilesetSummary = z.infer<typeof TilesetSummarySchema>;

export function toTilesetSummary(tileset: ApiTileset): TilesetSummary {
  const preview = tileset.tags?.preview?.version;
  const published = tileset.tags?.latest?.version;
  return {
    id: tileset.tilesetId,
    name: tileset.name,
    type: tileset.type,
    visibility: tileset.visibility,
    modified: tileset.modified,
    workbench_url:
      tileset.type === 'vector' ? workbenchUrl(tileset.tilesetId) : undefined,
    published_version: published,
    unpublished_changes: preview !== undefined && preview !== published
  };
}

export function describeTileset(tileset: TilesetSummary): string {
  const name =
    tileset.name && tileset.name !== tileset.id ? ` "${tileset.name}"` : '';
  const state = [
    tileset.type,
    tileset.visibility,
    tileset.published_version ? 'published' : 'never published',
    tileset.unpublished_changes ? 'unpublished changes' : undefined
  ]
    .filter(Boolean)
    .join(', ');
  const link = tileset.workbench_url ? `: ${tileset.workbench_url}` : '';
  return `${tileset.id}${name} (${state})${link}`;
}
