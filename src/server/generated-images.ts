import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { CodexImageOutput } from '../codex/types.js';
import { AppError } from '../shared/errors.js';
import { inFileRoots, type FileScope } from './local-files.js';
import { containsPath } from './projects.js';

const directoryName = 'generated_images';
const separator = sep === '\\' ? /[\\/]/ : /\//;

export function generatedImagesUnavailable() {
  return new AppError(
    'IMAGE_CODEX_HOME_UNAVAILABLE',
    '无法确认当前 Codex 实例的生成图片目录可以在本机读取',
    409,
  );
}

function outsideGeneratedImages() {
  return new AppError('IMAGE_OUTSIDE_PROJECT', '图片路径超出允许的预览目录', 403);
}

export async function generatedImageLocation(
  path: string,
  scope: FileScope,
  output?: CodexImageOutput,
) {
  const unchanged = { path, scope, generated: false };
  const segments = path.split(separator);
  const tilde = segments[0] === '~';
  const generatedDirectory = segments.some(
    (segment) => (sep === '\\' ? segment.toLowerCase() : segment) === directoryName,
  );
  if ((!tilde && !isAbsolute(path)) || !generatedDirectory) return unchanged;
  if (!output) {
    if (!tilde && inFileRoots(scope, resolve(path))) return unchanged;
    throw generatedImagesUnavailable();
  }

  const spelling = tilde ? output.userHome + sep + path.slice(2) : path;
  const candidate = resolve(spelling);
  const declaredRoot = join(output.home, directoryName);
  // Keep the prefix before the first traversal component so an attempted escape
  // cannot fall back to the broader project or temporary-directory scope.
  const pathSegments = spelling.split(separator);
  const traversal = pathSegments.indexOf('..');
  const prefix =
    traversal < 0 ? candidate : resolve(pathSegments.slice(0, traversal).join(sep) + sep);
  const namesRoot = (root: string) => containsPath(root, candidate) || containsPath(root, prefix);
  const declared = namesRoot(declaredRoot);
  const canonicalHome = await realpath(output.home).catch((error: unknown) => {
    if (declared || tilde) throw error;
    return undefined;
  });
  const canonicalRoot = canonicalHome && join(canonicalHome, directoryName);
  if (!canonicalRoot || (!declared && !namesRoot(canonicalRoot))) {
    if (tilde) throw outsideGeneratedImages();
    return unchanged;
  }
  if (traversal >= 0 || (sep === '\\' && candidate.slice(2).includes(':')))
    throw outsideGeneratedImages();
  if (!output.isCurrent()) throw generatedImagesUnavailable();

  // A configured Codex Home may have an alias. The generated directory itself
  // must be a real child of that home and cannot delegate to a different root.
  const directory = await lstat(declaredRoot);
  if (directory.isSymbolicLink() || (await realpath(declaredRoot)) !== canonicalRoot)
    throw outsideGeneratedImages();
  if (!directory.isDirectory())
    throw new AppError('IMAGE_NOT_FOUND', '图片文件不存在或已被删除', 404);
  if (!(await output.directoryMatches(declaredRoot, directory))) throw generatedImagesUnavailable();

  return {
    path: candidate,
    scope: { ...scope, fullAccess: false, roots: [{ canonicalRoot, aliases: [declaredRoot] }] },
    generated: true,
  };
}
