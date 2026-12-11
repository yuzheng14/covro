import { filePreviewFormat } from '../../shared/file-preview';

const drivePath = /^[a-z]:\/(?!\/)/i;
const scheme = /^[a-z][a-z\d+.-]*:/i;
const unsafePath = (value: string) =>
  Array.from(value).some(
    (character) =>
      character === '\\' || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
  );

/** A server filesystem path, never a browser URL or an authorization decision. */
export function localFilePath(destination: string, allowDrive = false): string | undefined {
  const invalidScheme = (value: string) =>
    scheme.test(value) && !(allowDrive && drivePath.test(value));
  if (!destination || destination !== destination.trim() || unsafePath(destination))
    return undefined;
  let encodedPath: string;
  if (/^file:/i.test(destination)) {
    // Parse only local file URIs and preserve dot segments for server validation.
    const local = /^file:\/\/(?:localhost)?(\/[^?#]*)/i.exec(destination);
    if (!local) return undefined;
    encodedPath = local[1]!;
  } else {
    if (invalidScheme(destination) || destination.startsWith('//')) return undefined;
    encodedPath = destination.split(/[?#]/, 1)[0] ?? '';
  }
  let path: string;
  try {
    path = decodeURIComponent(encodedPath);
  } catch {
    return undefined;
  }
  if (
    !path ||
    path !== path.trim() ||
    path.startsWith('//') ||
    invalidScheme(path) ||
    unsafePath(path)
  )
    return undefined;
  if (allowDrive && /^file:/i.test(destination) && drivePath.test(path.slice(1))) {
    return path.slice(1);
  }
  return path;
}

/** Resolve decoded relative destinations against the previewed file, not the session cwd. */
export function relativeToFile(path: string, baseFile?: string): string {
  return baseFile && !path.startsWith('/') && !path.startsWith('~/') && !drivePath.test(path)
    ? baseFile.slice(0, baseFile.lastIndexOf('/') + 1) + path
    : path;
}

export function localPreviewPath(destination: string): string | undefined {
  // Codex file references can include a source line suffix.
  const target = destination.replace(/:(\d+)(?::\d+)?$/, '');
  const video = localFilePath(target, true);
  if (video && filePreviewFormat(video) === 'video') return video;
  const path = localFilePath(target);
  return path && filePreviewFormat(path) ? path : undefined;
}

export function localPreviewUrl(threadId: string, path: string): string {
  const format = filePreviewFormat(path) ?? 'text';
  return `/api/threads/${encodeURIComponent(threadId)}/${format}?${new URLSearchParams({ path })}`;
}
