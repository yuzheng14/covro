import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import type { CodexClient } from '../codex/types.js';
import { AppError } from '../shared/errors.js';
import { inFileRoots, type FileScope } from './local-files.js';
import { containsPath } from './projects.js';

export type SkillSource = Pick<CodexClient, 'epoch' | 'ready' | 'imageOutput' | 'listSkills'>;

function unavailable() {
  return new AppError('MARKDOWN_SKILL_UNAVAILABLE', '无法确认当前 Codex 实例的 Skill 目录。', 409);
}

function outside() {
  return new AppError('MARKDOWN_OUTSIDE_PROJECT', 'Markdown 路径超出允许的预览目录。', 403);
}

// Only the individual Skill package can become a preview root.
async function matchPackage(candidate: string, home: string, subdirectory: string) {
  const declared = join(home, subdirectory);
  const canonicalHome = await realpath(home).catch(() => undefined);
  if (!canonicalHome) {
    if (containsPath(declared, candidate)) throw unavailable();
    return;
  }
  if (canonicalHome === parse(canonicalHome).root) throw unavailable();
  const registry = join(canonicalHome, subdirectory);
  const root = [declared, registry].find((path) => containsPath(path, candidate));
  if (!root) return;
  const components = relative(root, candidate).split(sep);
  const depth = components[0] === '.system' ? 2 : 1;
  if (components.length <= depth) throw outside();
  const names = components.slice(0, depth);
  const path = join(declared, ...names);
  const canonicalRoot = join(registry, ...names);
  return { path, canonicalRoot, declared, registry };
}

/** Resolve only extra Markdown access. Ordinary workspace, temp and explicit grants work offline. */
export async function skillDocumentLocation(path: string, scope: FileScope, codex: SkillSource) {
  const unchanged = { path, scope };
  const tilde = /^~[\\/]/.test(path);
  if (!tilde && (!isAbsolute(path) || inFileRoots(scope, resolve(path)))) return unchanged;
  if (!/(^|[\\/])skills[\\/]/i.test(path)) {
    if (tilde) throw outside();
    return unchanged;
  }
  const epoch = codex.epoch;
  // This is the same initialized app-server filesystem identity used for generated images.
  const output = codex.imageOutput?.();
  if (!output) throw unavailable();
  const assertCurrent = () => {
    const current = codex.imageOutput?.();
    if (
      !codex.ready ||
      codex.epoch !== epoch ||
      !output.isCurrent() ||
      current?.home !== output.home ||
      current.userHome !== output.userHome
    )
      throw unavailable();
  };
  assertCurrent();
  const candidate = tilde ? resolve(output.userHome, path.slice(2)) : resolve(path);
  if (sep === '\\' && candidate.slice(2).includes(':')) throw outside();

  // Newly created packages under the active CODEX_HOME do not need a catalog refresh.
  let skill = await matchPackage(candidate, output.home, 'skills');
  if (!skill) {
    skill = await matchPackage(candidate, output.userHome, join('.agents', 'skills'));
    if (!skill) throw outside();
    if (!codex.listSkills) throw unavailable();
    const catalog = await codex.listSkills(scope.cwd, true).catch(() => {
      throw unavailable();
    });
    assertCurrent();
    if (catalog.cwd !== scope.cwd) throw unavailable();
    const entries = [join(skill.path, 'SKILL.md'), join(skill.canonicalRoot, 'SKILL.md')];
    if (
      !catalog.skills.some(
        (entry) => entry.scope === 'user' && entry.enabled && entries.includes(entry.path),
      )
    )
      throw outside();
  }
  // A home can have an alias, but its registry and package must be real children.
  if (
    (await realpath(skill.declared)) !== skill.registry ||
    (await realpath(skill.path)) !== skill.canonicalRoot
  )
    throw outside();
  const directory = await lstat(skill.path);
  if (!directory.isDirectory()) throw outside();
  if (!(await output.directoryMatches(skill.path, directory))) throw unavailable();
  assertCurrent();
  // The manifest must itself be a regular file, including when opening a side document.
  if (!(await lstat(join(skill.path, 'SKILL.md'))).isFile()) throw outside();
  return {
    path: candidate,
    scope: {
      ...scope,
      fullAccess: false,
      roots: [{ canonicalRoot: skill.canonicalRoot, aliases: [skill.path] }],
    },
    assertCurrent,
  };
}
