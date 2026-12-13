import { Readable } from 'node:stream';
import { AppError } from '../shared/errors.js';
import { audioContentType, videoContentType } from '../shared/file-preview.js';
import { openLocalFile, type FileScope } from './local-files.js';

export async function openLocalMedia(
  path: string | undefined,
  scope: FileScope,
  kind: 'audio' | 'video',
) {
  const audio = kind === 'audio';
  const contentType = audio ? audioContentType : videoContentType;
  const { file, before, candidate } = await openLocalFile(path, scope, {
    code: audio ? 'AUDIO' : 'VIDEO',
    label: audio ? '音频' : '视频',
    validatePath(candidate) {
      if (contentType(candidate)) return;
      throw audio
        ? new AppError('UNSUPPORTED_AUDIO_TYPE', '不支持此音频文件类型', 415)
        : new AppError('UNSUPPORTED_VIDEO_TYPE', '仅支持 MP4 和 WebM 视频文件', 415);
    },
  });
  return { file, size: before.size, contentType: contentType(candidate)! };
}

function byteRange(header: string | null, size: number) {
  // Ignore unknown units and multipart requests. Native players use single byte ranges.
  if (!header || !/^bytes=/i.test(header) || header.includes(',')) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const [, first, last] = match;
  if (!first) {
    const suffix = Number(last);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : null;
  }
  const start = Number(first);
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

export async function streamMedia(
  { file, size, contentType }: Awaited<ReturnType<typeof openLocalMedia>>,
  request: Request,
) {
  const headers = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  // No validator is issued, so an If-Range precondition never matches.
  const head = request.method === 'HEAD';
  const range = byteRange(
    head || request.headers.has('If-Range') ? null : request.headers.get('Range'),
    size,
  );
  if (range === null) {
    await file.close();
    return {
      body: null,
      status: 416 as const,
      headers: { ...headers, 'Content-Range': `bytes */${size}` },
    };
  }
  const response = {
    status: range ? (206 as const) : (200 as const),
    headers: {
      ...headers,
      'Content-Length': String(range ? range.end - range.start + 1 : size),
      ...(range && { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` }),
    },
  };
  if (head || size === 0) {
    await file.close();
    return { ...response, body: null };
  }
  // Use the authorized descriptor. EOF, stream cancellation and client abort all close it.
  const body = Readable.toWeb(
    file.createReadStream({
      ...(range ?? { start: 0, end: size - 1 }),
      signal: request.signal,
    }),
    { strategy: { highWaterMark: 1 } },
  );
  return { ...response, body: body as ReadableStream<Uint8Array> };
}
