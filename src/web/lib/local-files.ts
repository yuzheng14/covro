import { filePreviewFormat } from '../../shared/file-preview';

const drivePath = /^[a-z]:[\\/](?![\\/])/i;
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

// Root-relative links can also address the gateway, static UI or a proxied site.
const sitePath =
  /^\/(?:(?:api|assets|preview|mcp|ws|cdn-cgi)(?:\/|$)|(?:index\.html|covro\.svg|favicon\.ico)$)/i;

/** Identify local paths independently of whether their contents can be previewed. */
export function localLinkPath(destination: string): string | undefined {
  // Strip Codex's line/column before the scheme check (e.g. README.md:12:3).
  const target = destination.split(/[?#]/, 1)[0]!.replace(/:\d+(?::\d+)?$/, '');
  const path = localFilePath(target, true);
  if (!path) return;
  if (/^file:/i.test(target) || drivePath.test(path) || path.startsWith('~/')) return path;
  if (sitePath.test(path)) return;
  // Preserve the final slash for explicit local directories. Ambiguous relative
  // links such as docs/ and ../ stay navigable in the browser.
  if (/^\/(?:Users|home|tmp|private|var|opt|usr|etc|Volumes|work|workspace)\//.test(path))
    return path;
  if (path.endsWith('/')) return;
  if (
    /^\.{1,2}\//.test(path) ||
    /(?:^|\/)(?:[^/]*\.[^./]+|README|LICENSE|Dockerfile|Makefile)$/.test(path)
  )
    return path;
}

export function localPreviewPath(destination: string): string | undefined {
  const path = localLinkPath(destination);
  return path && canPreviewFile(path) ? path : undefined;
}

export function canPreviewFile(path: string) {
  const format = filePreviewFormat(path);
  return !!format && (format === 'video' || format === 'audio' || !drivePath.test(path));
}

const absolute = (path: string) => /^(?:\/(?!\/)|[a-z]:[\\/])/i.test(path);

/** For display and clipboard only. Never resolve aliases or guess a home directory. */
export function displayFilePath(path: string, cwd?: string) {
  if (absolute(path)) return { text: path, unresolved: false };
  if (!cwd || !absolute(cwd) || /^~[^/]*\//.test(path)) return { text: path, unresolved: true };
  const windows = /^[a-z]:/i.test(cwd);
  const separator = windows && cwd.includes('\\') ? '\\' : '/';
  const parts = (windows ? cwd.slice(2).split(/[\\/]/) : cwd.split('/')).filter(Boolean);
  for (const part of path.split(windows ? /[\\/]/ : '/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  const root = windows ? cwd.slice(0, 2) : '';
  return { text: root + separator + parts.join(separator), unresolved: false };
}

export function localPreviewUrl(threadId: string, path: string, previewEpoch?: string): string {
  const format = filePreviewFormat(path) ?? 'text';
  const query = new URLSearchParams({ path });
  // Chromium can reuse buffered media across player remounts, even with no-store.
  // A new URL forces a fresh access check after the instance policy changes.
  if (previewEpoch) query.set('rev', previewEpoch);
  return `/api/threads/${encodeURIComponent(threadId)}/${format}?${query}`;
}
