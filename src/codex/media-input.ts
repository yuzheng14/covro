import { AppError } from '../shared/errors.js';
import type { ModelInfo } from '../shared/types.js';
import type { Tool } from './generated/Tool.js';
import type { ListMcpServerStatusParams } from './generated/v2/ListMcpServerStatusParams.js';
import type { ListMcpServerStatusResponse } from './generated/v2/ListMcpServerStatusResponse.js';
import { isRecord } from './transport.js';

/** Only the gateway resolves these paths, after authorizing the upload. */
export interface MediaInput {
  path: string;
  kind: 'audio' | 'video';
}

const connectorId = 'connector_openai_video_tool';

function accepts(tool: Tool | undefined, field: string) {
  const meta = tool?._meta;
  const schema = tool?.inputSchema;
  if (
    !isRecord(meta) ||
    (meta.connector_id ?? meta.connectorId) !== connectorId ||
    !isRecord(schema) ||
    schema.type !== 'object' ||
    !isRecord(schema.properties)
  )
    return false;
  const property = schema.properties[field];
  return (
    isRecord(property) &&
    property.type === 'string' &&
    Array.isArray(schema.required) &&
    schema.required.includes(field)
  );
}

/** Inventory only. Do not call any MCP tool or send a file while probing. */
export async function videoToolAvailable(
  threadId: string,
  request: (params: ListMcpServerStatusParams) => Promise<ListMcpServerStatusResponse>,
) {
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page = await request({
      threadId,
      serverName: 'codex_apps',
      connectorId,
      detail: 'toolsAndAuthOnly',
      limit: 50,
      ...(cursor ? { cursor } : {}),
    });
    for (const server of page.data) {
      if (
        server.name !== 'codex_apps' ||
        server.runtimeStatus !== 'connected' ||
        server.httpOrigin !== 'https://chatgpt.com' ||
        server.toolsError ||
        !['oAuth', 'bearerToken'].includes(server.authStatus) ||
        (server.httpUrl && new URL(server.httpUrl).origin !== server.httpOrigin)
      )
        continue;
      // app-server reports the connector's dotted names. Some catalogs expose
      // the flattened model-facing aliases instead. Match only these exact pairs.
      const tools = Object.values(server.tools);
      if (
        tools.some(
          (tool) =>
            (tool?.name === 'video_understanding.get_metadata' ||
              tool?.name === 'video_understanding_get_metadata') &&
            accepts(tool, 'path'),
        ) &&
        tools.some(
          (tool) =>
            (tool?.name === 'video_understanding.video_view' ||
              tool?.name === 'video_understanding_video_view') &&
            accepts(tool, 'source_ref'),
        )
      )
        return true;
    }
    cursor = page.nextCursor;
    if (cursor && (seen.has(cursor) || seen.size >= 100)) return false;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return false;
}

export function checkMediaModel(model: ModelInfo | undefined, video: boolean) {
  if (!model?.inputModalities?.includes('audio'))
    throw new AppError(
      'AUDIO_INPUT_UNAVAILABLE',
      'This provider and model have not confirmed audio input. Choose an audio-capable model and retry.',
      409,
    );
  if (video && !model.inputModalities.includes('image'))
    throw new AppError(
      'VIDEO_INPUT_UNAVAILABLE',
      'Video analysis requires a model that supports images and audio.',
      409,
    );
}

const videoMarker = `[Covro video attachment] Use only the Video Understanding connector (${connectorId}) get_metadata with local path `;
export function isVideoReference(text: string) {
  return text.startsWith(videoMarker) && text.endsWith('Do not send this file elsewhere.');
}
export function withoutVideoReferences(text: string) {
  const marker = text.indexOf(videoMarker);
  return marker < 0 ? text : text.slice(0, marker).trimEnd();
}

/** Never interpolate browser-supplied names or descriptions into instructions. */
export function videoReference(path: string) {
  return `${videoMarker}${JSON.stringify(path)}, then video_view with its source_ref. If unavailable, report the failure. Do not send this file elsewhere.`;
}
