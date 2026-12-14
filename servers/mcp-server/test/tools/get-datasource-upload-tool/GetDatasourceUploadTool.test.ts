// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature';

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { ServerContext } from '@modelcontextprotocol/server';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import { GetDatasourceUploadTool } from '../../../src/tools/get-datasource-upload-tool/GetDatasourceUploadTool.js';
import type { GetDatasourceUploadOutput } from '../../../src/tools/get-datasource-upload-tool/GetDatasourceUploadTool.output.schema.js';
import { structuredOf, textOf } from '../../utils/resultTestUtils.js';

const token = `sk.${Buffer.from(JSON.stringify({ u: 'test-user' })).toString('base64')}.sig`;
const withToken = { http: { authInfo: { token } } } as unknown as ServerContext;

const UPLOAD_ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

function setup(states: { status: number; body: unknown }[]) {
  const { httpRequest, mockHttpRequest } = setupHttpRequest();
  let reads = 0;
  mockHttpRequest.mockImplementation(async () => {
    const { status, body } = states[Math.min(reads++, states.length - 1)];
    return {
      ok: status < 300,
      status,
      statusText: status < 300 ? 'OK' : 'Error',
      headers: new Headers(),
      json: async () => body,
      text: async () => JSON.stringify(body)
    };
  });
  return { httpRequest, mockHttpRequest };
}

let now = 0;
const sleep = vi.fn(async (ms: number) => {
  now += ms;
});

describe('GetDatasourceUploadTool', () => {
  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sleep.mockClear();
  });

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setup([
      { status: 200, body: { upload_id: UPLOAD_ID, status: 'completed' } }
    ]);
    await new GetDatasourceUploadTool({ httpRequest, sleep }).run(
      { datasource: 'trails', upload_id: UPLOAD_ID },
      withToken
    );
    assertHeadersSent(mockHttpRequest);
  });

  it('waits for the upload to finish and reports it', async () => {
    const { httpRequest, mockHttpRequest } = setup([
      { status: 200, body: { upload_id: UPLOAD_ID, status: 'committed' } },
      {
        status: 200,
        body: {
          upload_id: UPLOAD_ID,
          status: 'completed',
          operation: 'overwrite',
          version: '42',
          warnings: []
        }
      }
    ]);
    const result = await new GetDatasourceUploadTool({
      httpRequest,
      sleep
    }).run({ datasource: 'trails', upload_id: UPLOAD_ID }, withToken);

    expect(new URL(mockHttpRequest.mock.calls[0][0]).pathname).toBe(
      `/db/v1/datasources/test-user/trails/uploads/${UPLOAD_ID}`
    );
    expect(mockHttpRequest).toHaveBeenCalledTimes(3);
    expect(structuredOf<GetDatasourceUploadOutput>(result)).toEqual({
      datasource: 'trails',
      upload_id: UPLOAD_ID,
      status: 'completed',
      done: true,
      operation: 'overwrite',
      version: '42',
      dropped_features: 0,
      warnings: []
    });
    expect(textOf(result)).toBe(
      `Upload ${UPLOAD_ID} to \`trails\` completed: version 42.\nEvery feature was ingested unchanged.`
    );
  });

  it('reports the version a completed upload was built on', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();
    mockHttpRequest.mockImplementation(async (url: string) => {
      const body = new URL(url).pathname.endsWith('/versions/42')
        ? { version: '42', parent_version: '41' }
        : { upload_id: UPLOAD_ID, status: 'completed', version: '42' };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const result = await new GetDatasourceUploadTool({
      httpRequest,
      sleep
    }).run({ datasource: 'trails', upload_id: UPLOAD_ID }, withToken);
    expect(structuredOf<GetDatasourceUploadOutput>(result).parent_version).toBe(
      '41'
    );
    expect(textOf(result)).toContain(
      'To undo it, restore version 41 with restore_datasource_version_tool.'
    );
  });

  it('says when there is no such upload', async () => {
    const { httpRequest } = setup([
      { status: 404, body: { message: 'Not Found' } }
    ]);
    const result = await new GetDatasourceUploadTool({
      httpRequest,
      sleep
    }).run({ datasource: 'trails', upload_id: UPLOAD_ID }, withToken);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `No upload ${UPLOAD_ID} for datasource \`trails\`.`
    );
  });

  it('names the scope it needs when the token is refused', async () => {
    const { httpRequest } = setup([
      { status: 403, body: { message: 'Forbidden' } }
    ]);
    const result = await new GetDatasourceUploadTool({
      httpRequest,
      sleep
    }).run({ datasource: 'trails', upload_id: UPLOAD_ID }, withToken);
    expect(textOf(result)).toBe(
      `Checking upload ${UPLOAD_ID} failed: 403: Forbidden. This needs an access token with the datasources:read scope.`
    );
  });

  it('accepts any upload_id the upload tool can hand back', async () => {
    const id = 'upload_7Hq-2';
    const { httpRequest } = setup([
      { status: 200, body: { upload_id: id, status: 'completed' } }
    ]);
    const result = await new GetDatasourceUploadTool({
      httpRequest,
      sleep
    }).run({ datasource: 'trails', upload_id: id }, withToken);
    expect(result.isError).toBeFalsy();
  });

  it('rejects an upload_id that could change the path', async () => {
    const { httpRequest, mockHttpRequest } = setup([]);
    const result = await new GetDatasourceUploadTool({
      httpRequest,
      sleep
    }).run({ datasource: 'trails', upload_id: '../../x' }, withToken);
    expect(result.isError).toBe(true);
    expect(mockHttpRequest).not.toHaveBeenCalled();
  });
});
