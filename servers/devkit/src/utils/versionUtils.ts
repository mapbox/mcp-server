// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface VersionInfo {
  name: string;
  version: string;
  sha: string;
  tag: string;
  branch: string;
}

export function getVersionInfo(): VersionInfo {
  const name = 'Mapbox Developer MCP server';
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    const dirname = path.dirname(fileURLToPath(import.meta.url));
    try {
      // version.json is written by the build; it isn't in Docker images,
      // which build without git
      const filePath = path.resolve(dirname, '..', 'version.json');
      const info = JSON.parse(readFileSync(filePath, 'utf-8')) as VersionInfo;
      info.name = name;
      return info;
    } catch {
      // Fall back to the package's own package.json (dist/<format>/utils -> root)
      const packageJsonPath = path.resolve(
        dirname,
        '..',
        '..',
        '..',
        'package.json'
      );
      const packageInfo = JSON.parse(
        readFileSync(packageJsonPath, 'utf-8')
      ) as {
        version?: string;
      };
      return {
        name,
        version: packageInfo.version || '0.0.0',
        sha: 'unknown',
        tag: 'unknown',
        branch: 'unknown'
      };
    }
  } catch {
    return {
      name: name,
      version: '0.0.0',
      sha: 'unknown',
      tag: 'unknown',
      branch: 'unknown'
    };
  }
}
