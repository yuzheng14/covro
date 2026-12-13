import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, parse, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Logger } from '../logging/logger.js';
import { AppError } from '../shared/errors.js';
import { previewModes, type PreviewAccessSettings } from '../shared/preview-access.js';
import type { AppDatabase } from './db/index.js';
import { preferences } from './db/schema.js';
import type { FileScope } from './local-files.js';

const key = 'gateway.preview-access';
const directory = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (path) =>
      isAbsolute(path) &&
      !path.split(/[\\/]/).includes('..') &&
      resolve(path) !== parse(resolve(path)).root &&
      !path.startsWith('//') &&
      !path.startsWith('\\\\') &&
      (process.platform !== 'win32' || /^[a-z]:[\\/][^:]*$/i.test(path)) &&
      ![...path].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127),
  );
const settings = z
  .object({
    mode: z.enum(previewModes),
    roots: z.array(z.object({ path: directory, canonicalRoot: directory }).strict()).max(64),
  })
  .strict();
const update = z
  .object({
    mode: z.enum(previewModes),
    directories: z.array(directory).max(64),
    revision: z.uuid(),
    confirmFullAccess: z.boolean().optional(),
  })
  .strict();

function invalidDirectory() {
  return new AppError(
    'PREVIEW_ACCESS_DIRECTORY',
    '请选择主机上存在的绝对目录，不能使用文件系统根目录。',
  );
}

/** Pin the host alias and its target together. A moved alias needs a separate new grant. */
async function canonicalDirectory(path: string, previous?: string) {
  try {
    const root = await realpath(path);
    if (previous && root !== previous) throw invalidDirectory();
    if (directory.safeParse(root).success && (await stat(root)).isDirectory()) return root;
  } catch {
    // A missing or inaccessible directory cannot be granted.
  }
  throw invalidDirectory();
}

/** One instance owns the database. Only the dedicated settings endpoint exposes the directory list. */
export class PreviewAccess {
  private revision = randomUUID();
  private current: z.infer<typeof settings> = { mode: 'standard', roots: [] };

  constructor(
    private readonly database: AppDatabase,
    private readonly logger: Logger,
  ) {
    const row = database
      .select({ value: preferences.value })
      .from(preferences)
      .where(eq(preferences.key, key))
      .get();
    if (!row) return;
    const saved = settings.safeParse(row.value);
    if (
      saved.success &&
      saved.data.roots.every(
        ({ path, canonicalRoot }) =>
          resolve(path) === path && resolve(canonicalRoot) === canonicalRoot,
      )
    )
      this.current = saved.data;
    else this.logger.warn('preview_access.invalid', { outcome: 'standard' });
  }

  snapshot(): PreviewAccessSettings {
    return {
      revision: this.revision,
      mode: this.current.mode,
      directories: this.current.roots.map((root) => root.path),
    };
  }

  async save(input: unknown) {
    const parsed = update.safeParse(input);
    if (!parsed.success) {
      if (parsed.error.issues.some((issue) => issue.path[0] === 'directories'))
        throw invalidDirectory();
      throw parsed.error;
    }
    const { mode, directories, revision, confirmFullAccess } = parsed.data;
    if (mode === 'full' && confirmFullAccess !== true)
      throw new AppError('PREVIEW_ACCESS_CONFIRM', '请先确认完全访问的风险。');
    const next = {
      mode,
      roots:
        mode === 'custom'
          ? await Promise.all(
              [...new Set(directories.map((path) => resolve(path)))].map(async (path) => ({
                path,
                canonicalRoot: await canonicalDirectory(
                  path,
                  this.current.roots.find((root) => root.path === path)?.canonicalRoot,
                ),
              })),
            )
          : this.current.roots,
    };
    // Check after async validation, immediately before the synchronous SQLite write.
    if (revision !== this.revision)
      throw new AppError('PREVIEW_ACCESS_CONFLICT', '文件预览权限已更改，请重新读取。', 409);
    if (isDeepStrictEqual(next, this.current)) return this.snapshot();
    this.database
      .insert(preferences)
      .values({ key, value: next })
      .onConflictDoUpdate({ target: preferences.key, set: { value: next } })
      .run();
    const previousState = this.current.mode;
    this.current = next;
    this.revision = randomUUID();
    this.logger.info('preview_access.saved', {
      previousState,
      state: mode,
      count: mode === 'custom' ? next.roots.length : 0,
    });
    return this.snapshot();
  }

  apply(scope: FileScope): FileScope {
    const { mode, roots } = this.current;
    if (mode === 'full') return { ...scope, fullAccess: true };
    if (mode !== 'custom') return scope;
    return {
      ...scope,
      roots: [
        ...scope.roots,
        ...roots.map(({ path, canonicalRoot }) => ({ canonicalRoot, aliases: [path] })),
      ],
    };
  }

  get version() {
    return this.revision;
  }
}
