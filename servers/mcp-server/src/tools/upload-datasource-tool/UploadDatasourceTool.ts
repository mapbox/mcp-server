// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { MapboxApiBasedTool } from '../MapboxApiBasedTool.js';
import type { HttpRequest } from '../../utils/types.js';
import type { ToolExecutionContext } from '../../utils/tracing.js';
import {
  NO_ACCOUNT,
  datasourcesUrl,
  errorResult,
  errorText,
  failure,
  hasData,
  trimPeriod
} from '../shared/datasources.js';
import {
  MAX_WAIT_SECONDS,
  READ_CUTOFF_MS,
  UPLOAD_ID,
  defaultSleep,
  describeUploadStatus,
  toUploadStatus,
  uploadResult,
  waitForUpload,
  type Sleep
} from '../shared/datasourceUploads.js';
import {
  UploadDatasourceInputSchema,
  type UploadDatasourceInput
} from './UploadDatasourceTool.input.schema.js';
import {
  UploadDatasourceOutputSchema,
  type UploadDatasourceOutput
} from './UploadDatasourceTool.output.schema.js';

/** The largest body a single-request upload accepts. */
export const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;

const TOO_LARGE = 'over the 300 MB a single upload accepts';

const CHUNK_BYTES = 1024 * 1024;

const ASK_USER =
  "Ask the user whether to add to it (mode 'append'), replace its features (mode 'overwrite'), or use another ID.";

export class UploadDatasourceTool extends MapboxApiBasedTool<
  typeof UploadDatasourceInputSchema,
  typeof UploadDatasourceOutputSchema
> {
  name = 'upload_datasource_tool';
  description =
    "Uploads geographic data to one of the user's Mapbox datasources, creating it first with mode 'create'. " +
    "Give the data as inline GeoJSON or, when this server runs on the user's computer, as a local file path. " +
    'Ingestion runs in the background: the tool waits up to wait_seconds, then returns the status, the version ' +
    'the upload produced, and any features that were dropped or changed on the way in. Tell the user about ' +
    'dropped features. If ingestion is still running, check on it later with get_datasource_upload_tool. ' +
    "If a result says it's unknown whether an upload went through, follow it: appending the same data again " +
    'could add the features twice.';
  annotations = {
    title: 'Upload Datasource',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  };

  private readonly sleep: Sleep;

  constructor({
    httpRequest,
    sleep = defaultSleep
  }: {
    httpRequest: HttpRequest;
    sleep?: Sleep;
  }) {
    super({
      inputSchema: UploadDatasourceInputSchema,
      outputSchema: UploadDatasourceOutputSchema,
      httpRequest
    });
    this.sleep = sleep;
  }

  protected async execute(
    input: UploadDatasourceInput,
    accessToken: string,
    context: ToolExecutionContext
  ): Promise<CallToolResult> {
    const started = Date.now();
    if ((input.geojson === undefined) === (input.file_path === undefined)) {
      return errorResult('Give exactly one of geojson and file_path.');
    }
    if (input.display_name !== undefined && input.mode !== 'create') {
      return errorResult(
        "display_name only applies with mode 'create'; it can't rename an existing datasource."
      );
    }
    const base = datasourcesUrl(accessToken, `/${input.datasource}`);
    if (!base) return errorResult(NO_ACCOUNT);

    const body =
      input.file_path !== undefined
        ? await this.readLocalFile(input.file_path, accessToken, context)
        : Buffer.from(JSON.stringify(input.geojson));
    if (!Buffer.isBuffer(body)) return body;
    if (body.length > MAX_UPLOAD_BYTES) {
      return errorResult(
        `The data is ${megabytes(body.length)}, ${TOO_LARGE}.`
      );
    }

    let created = false;
    let previousVersion: string | undefined;
    if (input.mode === 'create') {
      const createFailure = await this.create(base, input, started);
      if (createFailure) return createFailure;
      created = true;
    } else {
      // An upload to a missing datasource is accepted and only fails once ingested.
      const existing = await this.checkExists(base, input.datasource, started);
      if ('content' in existing) return existing;
      previousVersion = existing.main;
    }
    if (Date.now() >= started + MAX_WAIT_SECONDS * 1000) {
      return errorResult(
        `Ran out of time before uploading, so nothing was uploaded to \`${input.datasource}\`. ` +
          (created
            ? "The datasource was created and is empty: try again with mode 'append'."
            : 'Try again.')
      );
    }
    // Only an empty datasource can be created here, so the first upload appends to it.
    const operation = input.mode === 'overwrite' ? 'overwrite' : 'append';

    const uploadsUrl = new URL(base);
    uploadsUrl.pathname += '/uploads';
    uploadsUrl.searchParams.set('operation', operation);
    // Streamed so a failure can tell whether the server can have the whole body: without it, no upload exists.
    let fullySent = false;
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= body.length) {
          fullySent = true;
          controller.close();
          return;
        }
        controller.enqueue(body.subarray(offset, (offset += CHUNK_BYTES)));
      }
    });
    let uploadResponse: Response;
    try {
      const response = await this.httpRequest(uploadsUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(body.length)
        },
        body: stream,
        duplex: 'half',
        signal: budget(started, MAX_WAIT_SECONDS * 1000)
      });
      if (response.status >= 500) {
        return this.unknownUploadOutcome(input, created, `${response.status}`);
      }
      if (!response.ok) {
        return this.uploadFailure(response, input, created);
      }
      uploadResponse = response;
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      if (!fullySent) return this.notSent(input, created, error, timedOut);
      return this.unknownUploadOutcome(
        input,
        created,
        timedOut
          ? `it was still being sent after ${MAX_WAIT_SECONDS} seconds`
          : error instanceof Error
            ? error.message
            : String(error)
      );
    }

    let uploadId: unknown;
    try {
      ({ upload_id: uploadId } = (await uploadResponse.json()) as {
        upload_id?: unknown;
      });
    } catch {
      // Unreadable, like a missing upload_id.
    }
    if (typeof uploadId !== 'string' || !UPLOAD_ID.test(uploadId)) {
      return errorResult(
        (created ? `Created datasource \`${input.datasource}\`. ` : '') +
          `The upload to \`${input.datasource}\` was accepted, but its upload_id couldn't be read. Don't upload ` +
          'the same data again: it is being ingested.'
      );
    }

    const stateUrl = new URL(base);
    stateUrl.pathname += `/uploads/${encodeURIComponent(uploadId)}`;
    const waited = await waitForUpload({
      httpRequest: this.httpRequest,
      url: stateUrl,
      datasource: input.datasource,
      uploadId,
      started,
      deadline: started + input.wait_seconds * 1000,
      sleep: this.sleep,
      errorMessage: (r) => this.getErrorMessage(r)
    });
    if ('error' in waited) {
      return errorResult(
        `Upload ${uploadId} was accepted, but its status couldn't be read. ${waited.error} ` +
          "Don't upload the same data again: check on it with get_datasource_upload_tool and this upload_id."
      );
    }

    const status = toUploadStatus(input.datasource, waited.state);
    // A failed upload changed nothing, so there is nothing to undo.
    const undoable =
      previousVersion !== undefined &&
      status.status !== 'failed' &&
      status.status !== 'retry';
    const output: UploadDatasourceOutput = {
      ...status,
      created,
      ...(undoable ? { previous_version: previousVersion } : {})
    };
    let text = describeUploadStatus(status, waited.waitedSeconds);
    if (undoable) {
      const restore = `version ${previousVersion} with restore_datasource_version_tool`;
      text +=
        status.status === 'completed'
          ? `\nIt replaced version ${previousVersion}. To undo it, restore ${restore}.`
          : `\nOnce it completes, restoring ${restore} undoes it.`;
    }
    if (created) {
      text = `Created datasource \`${input.datasource}\`. ${text}`;
      if (status.status === 'failed' || status.status === 'retry') {
        text += ` The datasource holds no data from this upload; to try again, use mode 'append'.`;
      }
    }
    return uploadResult(output, text);
  }

  /** Reads a file to upload, only for a local stdio server running on its own token. */
  private async readLocalFile(
    filePath: string,
    accessToken: string,
    context: ToolExecutionContext
  ): Promise<Buffer | CallToolResult> {
    // An HTTP server without a bearer token also falls back to the env token.
    if (
      context.extra?.http !== undefined ||
      accessToken !== MapboxApiBasedTool.mapboxAccessToken
    ) {
      return errorResult(
        "file_path only works when this server runs on the user's own computer. Pass the data as geojson instead."
      );
    }
    const path =
      filePath === '~' || filePath.startsWith('~/')
        ? join(homedir(), filePath.slice(1))
        : filePath;
    if (!isAbsolute(path)) {
      return errorResult(
        `file_path must be an absolute path, not ${filePath}.`
      );
    }
    let file;
    try {
      // Non-blocking, so opening a FIFO doesn't wait for a writer.
      file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    } catch {
      return errorResult(`Can't read ${filePath}: no such file, or no access.`);
    }
    try {
      const info = await file.stat();
      if (!info.isFile()) return errorResult(`${filePath} is not a file.`);
      if (info.size === 0) return errorResult(`${filePath} is empty.`);
      if (info.size > MAX_UPLOAD_BYTES) {
        return errorResult(
          `${filePath} is ${megabytes(info.size)}, ${TOO_LARGE}.`
        );
      }
      return await file.readFile();
    } finally {
      await file.close();
    }
  }

  private async checkExists(
    base: URL,
    datasource: string,
    started: number
  ): Promise<CallToolResult | { main?: string }> {
    let response: Response;
    try {
      response = await this.httpRequest(base.toString(), {
        signal: budget(started, MAX_WAIT_SECONDS * 1000)
      });
    } catch (error) {
      return errorResult(
        `Looking up datasource \`${datasource}\` failed (${reasonOf(error)}), so nothing was uploaded.`
      );
    }
    if (response.ok) {
      try {
        const detail = (await response.json()) as {
          branches?: { name: string; version: string }[];
        };
        return {
          main: detail.branches?.find((b) => b.name === 'main')?.version
        };
      } catch {
        return {};
      }
    }
    if (response.status === 404) {
      return errorResult(
        `No datasource \`${datasource}\`. To make it, call again with mode 'create'.`
      );
    }
    return failure(
      `Looking up datasource \`${datasource}\``,
      response,
      await this.getErrorMessage(response),
      'datasources:read'
    );
  }

  private async create(
    base: URL,
    input: UploadDatasourceInput,
    started: number
  ): Promise<CallToolResult | undefined> {
    let response: Response;
    try {
      response = await this.httpRequest(base.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          input.display_name ? { display_name: input.display_name } : {}
        ),
        signal: budget(started, MAX_WAIT_SECONDS * 1000)
      });
    } catch (error) {
      return this.unknownCreateOutcome(
        base,
        input.datasource,
        reasonOf(error),
        started
      );
    }
    if (response.ok) return undefined;
    if (response.status === 409) {
      // An earlier create whose response was lost leaves an empty datasource behind.
      const existing = await this.lookUp(base, started);
      return errorResult(
        existing === 'empty'
          ? `A datasource \`${input.datasource}\` already exists and is empty, possibly from an earlier attempt: ` +
              "upload to it with mode 'append'."
          : `A datasource \`${input.datasource}\` already exists. ${ASK_USER}`
      );
    }
    if (response.status >= 500) {
      return this.unknownCreateOutcome(
        base,
        input.datasource,
        await this.getErrorMessage(response),
        started
      );
    }
    return failure(
      `Creating datasource \`${input.datasource}\``,
      response,
      await this.getErrorMessage(response),
      'datasources:write'
    );
  }

  /** A create that errored may still have happened, so look before saying which. */
  private async unknownCreateOutcome(
    base: URL,
    datasource: string,
    reason: string,
    started: number
  ): Promise<CallToolResult> {
    const failed = `Creating datasource \`${datasource}\` failed (${trimPeriod(reason)}), and nothing was uploaded.`;
    switch (await this.lookUp(base, started)) {
      case 'missing':
        return errorResult(
          `${failed} It wasn't created, so it's safe to try again.`
        );
      case 'empty':
        return errorResult(
          `${failed} The datasource exists now and is empty, so the create went through: upload to it with mode 'append'.`
        );
      case 'data':
        return errorResult(
          `${failed} A datasource \`${datasource}\` with data already exists. ${ASK_USER}`
        );
      default:
        return errorResult(
          `${failed} Whether it was created is unknown, so it's safe to try mode 'create' again.`
        );
    }
  }

  private async lookUp(
    base: URL,
    started: number
  ): Promise<'missing' | 'empty' | 'data' | 'unknown'> {
    try {
      const response = await this.httpRequest(base.toString(), {
        signal: budget(started, READ_CUTOFF_MS)
      });
      if (response.status === 404) return 'missing';
      if (!response.ok) return 'unknown';
      const detail = (await response.json()) as { branches?: unknown };
      if (!Array.isArray(detail.branches)) return 'unknown';
      return hasData({ branches: detail.branches }) ? 'data' : 'empty';
    } catch {
      return 'unknown';
    }
  }

  /** An upload stopped before all its data was sent, so the server has no upload. */
  private notSent(
    input: UploadDatasourceInput,
    created: boolean,
    error: unknown,
    timedOut: boolean
  ): CallToolResult {
    const why = timedOut
      ? `Sending the data took longer than ${MAX_WAIT_SECONDS} seconds, so it was stopped and nothing was uploaded ` +
        `to \`${input.datasource}\`. It is too large to send in one call on this connection: try a smaller file, or ` +
        'split the data and append it in parts.'
      : `Uploading to \`${input.datasource}\` failed (${trimPeriod(reasonOf(error))}) before all the data was ` +
        "sent, so nothing was uploaded. It's safe to try again.";
    return errorResult(
      created
        ? `${why} The datasource \`${input.datasource}\` was created and is empty: upload to it with mode 'append'.`
        : why
    );
  }

  /** An upload that errored after being sent may still have been queued. */
  private unknownUploadOutcome(
    input: UploadDatasourceInput,
    created: boolean,
    reason: string
  ): CallToolResult {
    const lead = created
      ? `Created datasource \`${input.datasource}\`, but uploading to it failed`
      : `Uploading to \`${input.datasource}\` failed`;
    const next =
      input.mode === 'overwrite'
        ? "Uploading the same data again with mode 'overwrite' is safe."
        : 'Ask the user before uploading the same data again: if this upload went through, appending again would add the features twice.';
    return errorResult(
      `${lead} (${trimPeriod(reason)}), and it's unknown whether the upload went through. ${next}`
    );
  }

  private async uploadFailure(
    response: Response,
    input: UploadDatasourceInput,
    created: boolean
  ): Promise<CallToolResult> {
    const emptyNote = created
      ? ` The datasource \`${input.datasource}\` was created but holds no data; upload to it again with mode 'append'.`
      : '';
    const message = await this.getErrorMessage(response);
    if (response.status === 422) {
      return errorResult(
        `The Datasources API can't ingest this data: ${trimPeriod(message)}.${emptyNote}`
      );
    }
    const result = failure(
      `Uploading to \`${input.datasource}\``,
      response,
      message,
      'datasources:write'
    );
    return emptyNote ? errorResult(errorText(result) + emptyNote) : result;
  }
}

/** Aborts a request once the call has run `ms`. */
function budget(started: number, ms: number): AbortSignal {
  return AbortSignal.timeout(Math.max(started + ms - Date.now(), 0));
}

function reasonOf(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'it took too long';
  }
  return error instanceof Error ? error.message : String(error);
}

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / (1024 * 1024))} MB`;
}
