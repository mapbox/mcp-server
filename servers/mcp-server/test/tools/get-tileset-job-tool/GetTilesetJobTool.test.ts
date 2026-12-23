// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect, vi } from 'vitest';
import { GetTilesetJobTool } from '../../../src/tools/get-tileset-job-tool/GetTilesetJobTool.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';
import {
  TILESET,
  apiJob,
  routes,
  withToken
} from '../tilesets/tilesetRoutes.js';

const JOB = `GET ${TILESET}/jobs/job1`;

describe('GetTilesetJobTool', () => {
  it('reads the job once by default', async () => {
    const { httpRequest, calls } = routes({
      [JOB]: { status: 200, body: apiJob('processing') }
    });
    const sleep = vi.fn(async () => {});
    const result = await new GetTilesetJobTool({ httpRequest, sleep }).run(
      { tileset: 'trees', job_id: 'job1' },
      withToken
    );
    expect(calls()).toEqual([JOB]);
    expect(sleep).not.toHaveBeenCalled();
    expect(structuredOf<{ done: boolean }>(result).done).toBe(false);
    expect(textOf(result)).not.toContain('render_map_tool');
  });

  it('waits for the job when asked', async () => {
    const { httpRequest } = routes({
      [JOB]: [
        { status: 200, body: apiJob('processing') },
        { status: 200, body: apiJob('success') }
      ]
    });
    const result = await new GetTilesetJobTool({
      httpRequest,
      sleep: async () => {}
    }).run({ tileset: 'trees', job_id: 'job1', wait_seconds: 30 }, withToken);
    expect(textOf(result)).toContain(
      'Job job1 published version v2 of `penny.trees`.'
    );
    expect(textOf(result)).toContain(
      'If this is a vector tileset and the user wants to see it on a map, call render_map_tool with tileset penny.trees and a sourceLayer from the latest published version.'
    );
    expect(textOf(result)).toContain('redraw_map');
  });

  it('keeps the job details and reports a failed publish as an error', async () => {
    const { httpRequest } = routes({
      [JOB]: {
        status: 200,
        body: apiJob('failed', { errors: ['Invalid layer'] })
      }
    });
    const result = await new GetTilesetJobTool({ httpRequest }).run(
      { tileset: 'trees', job_id: 'job1' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      job_id: 'job1',
      stage: 'failed'
    });
    expect(textOf(result)).toContain('Invalid layer');
  });

  it('says what went wrong reading the job', async () => {
    const { httpRequest } = routes({});
    const result = await new GetTilesetJobTool({ httpRequest }).run(
      { tileset: 'trees', job_id: 'job1' },
      withToken
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'Checking job job1 of `penny.trees` failed: 404'
    );
  });
});
