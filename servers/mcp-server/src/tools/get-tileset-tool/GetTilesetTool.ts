// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import {
  NO_ACCOUNT,
  errorResult,
  failure,
  okResult
} from '../shared/apiResults.js';
import {
  READ_SCOPES,
  describeTileset,
  fullTilesetId,
  noTileset,
  tilesetsErrorMessage,
  tilesetsUrl,
  toTilesetSummary,
  type ApiTileset
} from '../shared/tilesets.js';
import {
  describeJob,
  latestJobPath,
  toJob,
  type ApiJob
} from '../shared/tilesetJobs.js';
import type { Recipe } from '../shared/tilesetRecipes.js';
import {
  GetTilesetInputSchema,
  type GetTilesetInput
} from './GetTilesetTool.input.schema.js';
import {
  GetTilesetOutputSchema,
  type GetTilesetOutput
} from './GetTilesetTool.output.schema.js';

export class GetTilesetTool extends MapboxApiBasedTool<
  typeof GetTilesetInputSchema,
  typeof GetTilesetOutputSchema
> {
  name = 'get_tileset_tool';
  description =
    "Describes one of the user's tilesets: its recipe (which datasources it tiles, as which layers, at which " +
    'zooms), the version maps show, whether it has unpublished changes, and its latest publish job.';
  annotations = {
    title: 'Get Tileset',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  };

  constructor({ httpRequest }: { httpRequest: HttpRequest }) {
    super({
      inputSchema: GetTilesetInputSchema,
      outputSchema: GetTilesetOutputSchema,
      httpRequest
    });
  }

  protected async execute(
    input: GetTilesetInput,
    accessToken: string
  ): Promise<CallToolResult> {
    const id = fullTilesetId(accessToken, input.tileset);
    if (!id) return errorResult(NO_ACCOUNT);
    const read = (path: string) =>
      this.httpRequest(tilesetsUrl(accessToken, path).toString());
    const [tileset, recipe, jobs] = await Promise.all([
      read(id),
      read(`${id}/recipe`),
      read(latestJobPath(id))
    ]);

    if (tileset.status === 404) return noTileset(id);
    for (const response of [tileset, recipe, jobs]) {
      if (!response.ok && response.status !== 404) {
        return failure(
          `Reading tileset \`${id}\``,
          response,
          await tilesetsErrorMessage(response),
          READ_SCOPES
        );
      }
    }
    const [latestJob] = jobs.ok ? ((await jobs.json()) as ApiJob[]) : [];
    const output: GetTilesetOutput = {
      ...toTilesetSummary((await tileset.json()) as ApiTileset),
      recipe: recipe.ok
        ? ((await recipe.json()) as { recipe: Recipe }).recipe
        : undefined,
      latest_job: latestJob && toJob(id, latestJob)
    };
    const text = [
      describeTileset(output),
      output.recipe
        ? `Recipe: ${JSON.stringify(output.recipe)}`
        : 'No recipe yet.',
      output.latest_job
        ? `Latest publish: ${describeJob(output.latest_job)}`
        : undefined,
      output.workbench_url
        ? `Preview, edit and publish in Data Workbench: ${output.workbench_url}`
        : undefined
    ]
      .filter(Boolean)
      .join('\n');
    return okResult(text, output);
  }
}
