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

export function videoContentType(path: string): 'video/mp4' | 'video/webm' | undefined {
  if (/\.mp4$/i.test(path)) return 'video/mp4';
  if (/\.webm$/i.test(path)) return 'video/webm';
  return undefined;
}

export function filePreviewFormat(
  path: string,
): 'markdown' | 'json' | 'text' | 'video' | undefined {
  if (videoContentType(path)) return 'video';
  if (/\.(md|markdown)$/i.test(path)) return 'markdown';
  if (/\.json$/i.test(path)) return 'json';
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase();
  return PLAIN_TEXT_EXTENSIONS.some((value) => value === extension) ? 'text' : undefined;
}
