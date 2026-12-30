import { constants, realpathSync, statSync } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, parse, resolve } from 'node:path';
import { AppError } from '../shared/errors.js';
import { containsPath } from './projects.js';

export interface FileRoot {
  canonicalRoot: string;
  aliases: string[];
}

export interface FileScope {
  cwd: string;
  roots: readonly FileRoot[];
  fullAccess?: boolean;
  excludedRoots?: readonly string[];
}

/** Capture server-owned roots once; clients cannot nominate a temporary directory. */
export function temporaryFileRoots(): FileRoot[] {
  const roots = new Map<string, FileRoot>();
  for (const directory of [tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])]) {
    if (!isAbsolute(directory)) continue;
    const alias = resolve(directory);
    if (alias === parse(alias).root) continue;
    try {
      const canonicalRoot = realpathSync(alias);
      if (canonicalRoot === parse(canonicalRoot).root || !statSync(canonicalRoot).isDirectory())
        continue;
      const root = roots.get(canonicalRoot) ?? { canonicalRoot, aliases: [] };
      if (!root.aliases.includes(alias)) root.aliases.push(alias);
      roots.set(canonicalRoot, root);
    } catch {
      // Unavailable temp locations do not prevent previews in the remaining roots.
    }
  }
  return [...roots.values()];
}

/** Check the literal spelling before following any filesystem aliases. */
export function inFileRoots(scope: FileScope, candidate: string): boolean {
  return (
    scope.fullAccess ||
    scope.roots.some(
      (root) =>
        containsPath(root.canonicalRoot, candidate) ||
        root.aliases.some((alias) => containsPath(alias, candidate)),
    )
  );
}

interface FilePolicy {
  resolveLocation?: (path: string, scope: FileScope) => Promise<{ path: string; scope: FileScope }>;
  code: 'DOWNLOAD' | 'IMAGE' | 'MARKDOWN' | 'JSON' | 'TEXT' | 'VIDEO' | 'AUDIO' | 'VISUALIZATION';
  label: string;
  validatePath: (path: string) => void;
}

type BufferedFilePolicy = FilePolicy & { maxBytes: number; sizeError: string };

function outsideProject(policy: FilePolicy): AppError {
  return new AppError(
    `${policy.code}_OUTSIDE_PROJECT`,
    `${policy.label}路径超出允许的预览目录`,
    403,
  );
}

function changedFile(policy: FilePolicy): AppError {
  return new AppError(`${policy.code}_CHANGED`, `${policy.label}文件已变化，请重新打开预览`, 409);
}

function fileError(error: unknown, policy: FilePolicy): AppError {
  if (error instanceof AppError) return error;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT' || code === 'ENOTDIR')
    return new AppError(`${policy.code}_NOT_FOUND`, `${policy.label}文件不存在或已被删除`, 404);
  if (code === 'ELOOP') return outsideProject(policy);
  return new AppError(`${policy.code}_UNREADABLE`, `${policy.label}文件不可读取`, 403);
}

/** Open a verified local preview file. The caller owns the returned handle. */
export async function openLocalFile(
  path: string | undefined,
  scope: FileScope,
  policy: FilePolicy | BufferedFilePolicy,
) {
  const windowsDrivePath = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(path ?? '');
  if (
    !path ||
    path.length > 4096 ||
    [...path].some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    (!windowsDrivePath && /^[a-z][a-z\d+.-]*:/i.test(path)) ||
    path.startsWith('//') ||
    path.startsWith('\\\\')
  )
    throw new AppError(`INVALID_${policy.code}_PATH`, `${policy.label}路径无效`, 400);

  try {
    const location = policy.resolveLocation
      ? await policy.resolveLocation(path, scope)
      : { path, scope };
    const candidate = resolve(location.scope.cwd, location.path);
    if (!inFileRoots(location.scope, candidate)) throw outsideProject(policy);
    const isAllowed = (path: string) =>
      !location.scope.excludedRoots?.some((root) => containsPath(root, path)) &&
      (location.scope.fullAccess ||
        location.scope.roots.some((root) => containsPath(root.canonicalRoot, path)));
    policy.validatePath(candidate);

    const canonical = await realpath(candidate);
    if (!isAllowed(canonical)) throw outsideProject(policy);
    if (canonical !== candidate) policy.validatePath(canonical);
    // NOFOLLOW rejects a last-component symlink swapped in after realpath. NONBLOCK
    // ensures opening a substituted FIFO cannot leave the request waiting forever.
    const file = await open(
      canonical,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const before = await file.stat();
      if (!before.isFile())
        throw new AppError(`${policy.code}_NOT_FILE`, `${policy.label}路径不是普通文件`, 415);
      if ('maxBytes' in policy && before.size > policy.maxBytes)
        throw new AppError(`${policy.code}_TOO_LARGE`, policy.sizeError, 413);

      // Recheck the path and opened inode to detect ordinary concurrent replacements.
      // Node's portable file API cannot make parent-directory traversal race-free.
      const verifyPath = async () => {
        const current = await realpath(candidate);
        if (!isAllowed(current)) throw outsideProject(policy);
        if (current !== canonical) throw changedFile(policy);
        const currentStat = await stat(current);
        if (currentStat.dev !== before.dev || currentStat.ino !== before.ino)
          throw changedFile(policy);
      };
      await verifyPath();
      return { file, candidate, path: canonical, before, verifyPath };
    } catch (error) {
      await file.close();
      throw error;
    }
  } catch (error) {
    throw fileError(error, policy);
  }
}

/** Bounded reads revalidate the path and file contents before returning any bytes. */
export async function readLocalFile(
  path: string | undefined,
  scope: FileScope,
  policy: BufferedFilePolicy,
) {
  const { file, path: canonical, before, verifyPath } = await openLocalFile(path, scope, policy);
  try {
    // One extra byte detects growth without letting readFile allocate unbounded data.
    const data = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < data.length) {
      const { bytesRead } = await file.read(data, length, data.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > policy.maxBytes)
      throw new AppError(`${policy.code}_TOO_LARGE`, policy.sizeError, 413);
    const after = await file.stat();
    if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
      throw changedFile(policy);
    await verifyPath();
    const bytes = data.subarray(0, length);
    return { bytes, path: canonical };
  } catch (error) {
    throw fileError(error, policy);
  } finally {
    await file.close();
  }
}
