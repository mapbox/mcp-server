// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import type { CallToolResult } from '@modelcontextprotocol/server';
import type { HttpRequest } from '../../utils/types.js';
import type { ToolExecutionContext } from '../../utils/tracing.js';
import { getUserNameFromToken } from '../../utils/jwtUtils.js';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { DeleteStyleInput } from './DeleteStyleTool.input.schema.js';
import { DeleteStyleSchema } from './DeleteStyleTool.input.schema.js';

export class DeleteStyleTool extends MapboxApiBasedTool<
  typeof DeleteStyleSchema
> {
  name = 'delete_style_tool';
  description = 'Delete a Mapbox style by ID';
  readonly annotations = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
    title: 'Delete Mapbox Style Tool'
  };

  constructor(params: { httpRequest: HttpRequest }) {
    super({ inputSchema: DeleteStyleSchema, httpRequest: params.httpRequest });
  }

  protected async execute(
    input: DeleteStyleInput,
    accessToken: string,
    _context: ToolExecutionContext
  ): Promise<CallToolResult> {
    const username = getUserNameFromToken(accessToken);
    const url = `${MapboxApiBasedTool.mapboxApiEndpoint}styles/v1/${encodeURIComponent(username)}/${encodeURIComponent(input.styleId)}?access_token=${accessToken}`;

    const response = await this.httpRequest(url, {
      method: 'DELETE'
    });

    if (response.status !== 204) {
      return this.handleApiError(response, 'delete style');
    }

    return {
      content: [
        {
          type: 'text',
          text: 'Style deleted successfully'
        }
      ],
      isError: false
    };
  }
}
