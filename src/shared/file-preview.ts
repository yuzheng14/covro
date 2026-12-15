/** Formats rendered literally, without parsing, executing or rewriting their contents. */
export const PLAIN_TEXT_EXTENSIONS = [
  'txt',
  'csv',
  'tsv',
  'toml',
  'yaml',
  'yml',
  'jsonl',
  'log',
  'ini',
] as const;

// HEAD has no body. Only these path-free codes may be returned by media probes.
export const mediaErrorHeader = 'X-Covro-Media-Error';
export function mediaProbeReason(kind: 'audio' | 'video', status: number, code: string | null) {
  const prefix = kind === 'audio' ? 'AUDIO' : 'VIDEO';
  if (status === 403) {
    if (code === `${prefix}_OUTSIDE_PROJECT`) return 'scope';
    if (code === `${prefix}_UNREADABLE`) return 'unreadable';
  }
  if (status === 409 && (code === `${prefix}_CHANGED` || code === 'PREVIEW_ACCESS_CHANGED'))
    return 'changed';
}

export function videoContentType(path: string): 'video/mp4' | 'video/webm' | undefined {
  if (/\.mp4$/i.test(path)) return 'video/mp4';
  if (/\.webm$/i.test(path)) return 'video/webm';
  return undefined;
}

// Match containers only. The browser determines whether it can decode the actual track.
export function audioContentType(path: string) {
  if (/\.mp3$/i.test(path)) return 'audio/mpeg';
  if (/\.wav$/i.test(path)) return 'audio/wav';
  if (/\.m4a$/i.test(path)) return 'audio/mp4';
  if (/\.(ogg|oga|opus)$/i.test(path)) return 'audio/ogg';
  if (/\.flac$/i.test(path)) return 'audio/flac';
  return undefined;
}

export function filePreviewFormat(
  path: string,
): 'markdown' | 'json' | 'text' | 'video' | 'audio' | undefined {
  if (videoContentType(path)) return 'video';
  if (audioContentType(path)) return 'audio';
  if (/\.(md|markdown)$/i.test(path)) return 'markdown';
  if (/\.json$/i.test(path)) return 'json';
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase();
  return PLAIN_TEXT_EXTENSIONS.some((value) => value === extension) ? 'text' : undefined;
}
