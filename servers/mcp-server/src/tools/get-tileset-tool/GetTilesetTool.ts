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
  jobHistoryHint,
  readRecentJobs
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
    'zooms), the version maps show, whether it has unpublished changes, its latest job and any running publish.';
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
    const [tileset, recipe, { accessDenied, ...jobs }] = await Promise.all([
      this.httpRequest(tilesetsUrl(accessToken, id).toString()),
      this.httpRequest(tilesetsUrl(accessToken, `${id}/recipe`).toString()),
      readRecentJobs(this.httpRequest, accessToken, id)
    ]);

    if (tileset.status === 404) return noTileset(id);
    for (const response of [tileset, recipe]) {
      if (!response.ok && response.status !== 404) {
        return failure(
          `Reading tileset \`${id}\``,
          response,
          await tilesetsErrorMessage(response),
          READ_SCOPES
        );
      }
    }
    const output: GetTilesetOutput = {
      ...toTilesetSummary((await tileset.json()) as ApiTileset),
      recipe: recipe.ok
        ? ((await recipe.json()) as { recipe: Recipe }).recipe
        : undefined,
      ...jobs
    };
    const olderJobId =
      output.running_job_id !== output.latest_job?.job_id
        ? output.running_job_id
        : undefined;
    let jobWarning: string | undefined;
    if (output.running_job_unknown) {
      const reason = output.latest_job
        ? 'An older publish may still be running.'
        : "Couldn't check publish jobs. A publish may still be running.";
      jobWarning = `${reason} ${jobHistoryHint(id, Boolean(output.workbench_url), accessDenied)}`;
    }
    const text = [
      describeTileset(output),
      output.recipe
        ? `Recipe: ${JSON.stringify(output.recipe)}`
        : 'No recipe yet.',
      output.latest_job
        ? `Latest publish: ${describeJob(output.latest_job)}`
        : undefined,
      olderJobId
        ? `Job ${olderJobId} is still running. Check it with get_tileset_job_tool before publishing again.`
        : undefined,
      jobWarning
    ]
      .filter(Boolean)
      .join('\n');
    return okResult(text, output);
  }
}
