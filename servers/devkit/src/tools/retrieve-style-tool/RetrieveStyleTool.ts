// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { getUserNameFromToken } from '../../utils/jwtUtils.js';
import { filterExpandedMapboxStyles } from '../../utils/styleUtils.js';
import type { ToolExecutionContext } from '../../utils/tracing.js';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { RetrieveStyleInput } from './RetrieveStyleTool.input.schema.js';
import { RetrieveStyleSchema } from './RetrieveStyleTool.input.schema.js';
import type { HttpRequest } from '../../utils/types.js';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { MapboxStyleOutput } from './RetrieveStyleTool.output.schema.js';
import { MapboxStyleOutputSchema } from './RetrieveStyleTool.output.schema.js';

export class RetrieveStyleTool extends MapboxApiBasedTool<
  typeof RetrieveStyleSchema,
  typeof MapboxStyleOutputSchema
> {
  name = 'retrieve_style_tool';
  description = 'Retrieve a specific Mapbox style by ID';
  readonly annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
    title: 'Retrieve Mapbox Style Tool'
  };

  constructor(params: { httpRequest: HttpRequest }) {
    super({
      inputSchema: RetrieveStyleSchema,
      outputSchema: MapboxStyleOutputSchema,
      httpRequest: params.httpRequest
    });
  }

  protected async execute(
    input: RetrieveStyleInput,
    accessToken: string,
    _context: ToolExecutionContext
  ): Promise<CallToolResult> {
    const username = getUserNameFromToken(accessToken);
    const url = `${MapboxApiBasedTool.mapboxApiEndpoint}styles/v1/${encodeURIComponent(username)}/${encodeURIComponent(input.styleId)}?access_token=${accessToken}`;

    const response = await this.httpRequest(url);

    if (!response.ok) {
      return this.handleApiError(response, 'retrieve style');
    }

    const rawData = await response.json();
    // Validate response against schema with graceful fallback
    let data: MapboxStyleOutput;
    try {
      data = MapboxStyleOutputSchema.parse(rawData);
    } catch (validationError) {
      return this.handleValidationError(validationError);
    }

    this.log(
      'info',
      `RetrieveStyleTool: Successfully retrieved style ${data.id}`
    );

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(filterExpandedMapboxStyles(data), null, 2)
        }
      ],
      structuredContent: filterExpandedMapboxStyles(data),
      isError: false
    };
  }
}
