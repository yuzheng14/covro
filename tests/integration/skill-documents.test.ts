import {
  chmodSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import * as files from '../../src/server/local-files.js';
import { MAX_MARKDOWN_BYTES } from '../../src/server/markdown.js';
import type { SkillCatalog } from '../../src/shared/skills.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';

const resources: ReturnType<typeof harness>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const resource of resources.splice(0)) resource.close();
});

async function setup() {
  vi.spyOn(files, 'temporaryFileRoots').mockReturnValue([]);
  const { logger, records } = captureLogger();
  const resource = harness(logger, { withUnassigned: true });
  resources.push(resource);
  const { codex, service, project, directory } = resource;
  const config = parseConfig(
    { projects: [{ id: 'project', name: 'Test', path: project }] },
    join(directory, 'config.json'),
  );
  const app = createApp({ config, service, staticDir: directory, logger });
  const op = await service.createThread('project', { clientOperationId: operationId() });
  const threadId = (op.result as { threadId: string }).threadId;
  const userHome = join(directory, 'reader');
  const home = join(userHome, '.codex');
  const agents = join(userHome, '.agents', 'skills', 'weekly');
  const custom = join(directory, 'private-codex');
  const isCurrent = vi.fn(() => true);
  const directoryMatches = vi.fn(async () => true);
  const listSkills = vi.fn(async (cwd: string): Promise<SkillCatalog> => ({
    cwd,
    errors: [],
    skills: [],
  }));
  Object.assign(codex, { listSkills });
  function activate(base: string) {
    codex.imageOutput = () => ({ home: base, userHome, isCurrent, directoryMatches });
  }
  activate(home);
  const read = (path: string) => service.getThreadMarkdown(threadId, path);
  const url = (path: string) =>
    `http://127.0.0.1:8787/api/threads/${threadId}/markdown?${new URLSearchParams({ path })}`;
  return {
    ...resource,
    app,
    records,
    threadId,
    read,
    url,
    home,
    userHome,
    agents,
    custom,
    activate,
    isCurrent,
    directoryMatches,
    listSkills,
  };
}

function createSkill(root: string) {
  mkdirSync(join(root, 'references', 'nested'), { recursive: true });
  writeFileSync(join(root, 'SKILL.md'), '# Weekly summary');
  writeFileSync(join(root, 'references', '使用 说明.md'), '# Instructions');
  writeFileSync(join(root, 'references', 'nested', 'next.MARKDOWN'), '# Next');
}

it('previews new Skills in the running home without waiting for discovery and drops old grants on instance changes', async () => {
  const { home, custom, read, activate, app, url, directoryMatches, listSkills, codex, records } =
    await setup();
  const skill = join(home, 'skills', 'weekly');
  const other = join(custom, 'skills', 'weekly');
  createSkill(skill);
  const path = '~/.codex/skills/weekly/SKILL.md';
  const response = await app.request(url(path));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({
    content: '# Weekly summary',
    path: realpathSync(join(skill, 'SKILL.md')),
  });
  await expect(read(join(skill, 'references', '使用 说明.md'))).resolves.toMatchObject({
    content: '# Instructions',
  });
  expect(directoryMatches).toHaveBeenCalledWith(skill, expect.anything());
  createSkill(other);
  await expect(read(join(other, 'SKILL.md'))).rejects.toMatchObject({ status: 403 });
  codex.reset();
  activate(custom);
  await expect(read(path)).rejects.toMatchObject({ status: 403 });
  await expect(read(join(other, 'references', 'nested', 'next.MARKDOWN'))).resolves.toMatchObject({
    content: '# Next',
  });
  const alias = join(custom, '..', 'custom-alias');
  symlinkSync(custom, alias, 'dir');
  activate(alias);
  for (const root of [alias, realpathSync(custom)])
    await expect(read(join(root, 'skills', 'weekly', 'SKILL.md'))).resolves.toMatchObject({
      content: '# Weekly summary',
    });
  expect(listSkills).not.toHaveBeenCalled();
  expect(JSON.stringify(records)).not.toMatch(/Weekly summary|weekly|private-codex/);
});

it('requires a fresh exact package and cwd for user Skills outside CODEX_HOME', async () => {
  const { read, agents, project, listSkills, codex, home } = await setup();
  mkdirSync(home, { recursive: true });
  createSkill(agents);
  createSkill(agents + '-other');
  const cwd = realpathSync(project);
  const entry = {
    name: 'weekly',
    scope: 'user' as const,
    path: join(agents, 'SKILL.md'),
    description: '',
    pluginId: null,
    enabled: true,
  };
  const catalog: SkillCatalog = { cwd, errors: [], skills: [entry] };
  const path = '~/.agents/skills/weekly/references/使用 说明.md';
  await expect(read(path)).rejects.toMatchObject({ status: 403 });
  listSkills.mockResolvedValue(catalog);
  await expect(read(path)).resolves.toMatchObject({ content: '# Instructions' });
  expect(listSkills).toHaveBeenLastCalledWith(cwd, true);
  await expect(read(join(agents + '-other', 'SKILL.md'))).rejects.toMatchObject({ status: 403 });
  listSkills.mockResolvedValueOnce({ ...catalog, cwd: agents });
  await expect(read(path)).rejects.toMatchObject({ status: 409 });
  listSkills.mockResolvedValueOnce({ ...catalog, skills: [{ ...entry, scope: 'repo' }] });
  await expect(read(path)).rejects.toMatchObject({ status: 403 });
  listSkills.mockResolvedValueOnce({ ...catalog, skills: [{ ...entry, enabled: false }] });
  await expect(read(path)).rejects.toMatchObject({ status: 403 });
  const pending = deferred<SkillCatalog>();
  listSkills.mockClear().mockReturnValueOnce(pending.promise);
  const reading = read(path);
  await vi.waitFor(() => expect(listSkills).toHaveBeenCalledTimes(1));
  codex.reset();
  pending.resolve(catalog);
  await expect(reading).rejects.toMatchObject({ code: 'MARKDOWN_SKILL_UNAVAILABLE' });
  listSkills.mockRejectedValueOnce(new Error('unavailable'));
  await expect(read(path)).rejects.toMatchObject({ status: 409 });
  listSkills.mockResolvedValueOnce({ ...catalog, skills: [] });
  await expect(read(path)).rejects.toMatchObject({ status: 403 });
});

it('isolates the Skill, verifies real target extensions, and never grants other file readers access', async () => {
  const { read, home, userHome, service, threadId, app, url, records } = await setup();
  const skill = join(home, 'skills', 'weekly');
  createSkill(skill);
  const secret = join(home, 'private.md');
  writeFileSync(secret, 'outside-private-content');
  symlinkSync(secret, join(skill, 'escape.md'));
  symlinkSync(home, join(skill, 'references', 'escape'), 'dir');
  symlinkSync(home, join(home, 'skills', 'redirected'), 'dir');
  writeFileSync(join(skill, 'run.sh'), 'hidden');
  symlinkSync(join(skill, 'run.sh'), join(skill, 'read.md'));
  for (const path of [
    secret,
    join(userHome, 'notes.md'),
    join(home, 'skills-old', 'weekly', 'SKILL.md'),
    skill + '/../../private.md',
    join(skill, 'escape.md'),
    join(skill, 'references', 'escape', 'private.md'),
    join(home, 'skills', 'redirected', 'private.md'),
  ])
    await expect(read(path)).rejects.toMatchObject({ status: 403 });
  for (const path of ['run.sh', 'read.md'])
    await expect(read(join(skill, path))).rejects.toMatchObject({ status: 415 });
  writeFileSync(join(skill, 'config.json'), '{}');
  for (const [name, readOther] of [
    ['config.json', service.getThreadJson],
    ['config.toml', service.getThreadText],
    ['cover.png', service.getThreadImage],
    ['demo.mp4', service.openThreadVideo],
    ['page.html', service.getThreadVisualization],
  ] as const) {
    writeFileSync(join(skill, name), 'private');
    await expect(readOther.bind(service)(threadId, join(skill, name))).rejects.toMatchObject({
      status: 403,
    });
  }
  expect(
    (
      await app.request(url(join(skill, 'SKILL.md')), {
        headers: { Origin: 'https://foreign.invalid' },
      })
    ).status,
  ).toBe(403);
  expect(records).toContainEqual(
    expect.objectContaining({ event: 'http.failed', errorCode: 'INVALID_ORIGIN' }),
  );
  expect(JSON.stringify(records)).not.toContain('weekly');
});

it('fails closed for changed identities, missing or unreadable files, and keeps ordinary previews available offline', async () => {
  const { home, read, project, codex, isCurrent, directoryMatches } = await setup();
  const skill = join(home, 'skills', 'weekly');
  createSkill(skill);
  const path = join(skill, 'SKILL.md');
  directoryMatches.mockResolvedValueOnce(false);
  await expect(read(path)).rejects.toMatchObject({ code: 'MARKDOWN_SKILL_UNAVAILABLE' });
  isCurrent.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(read(path)).rejects.toMatchObject({ status: 409 });
  await expect(read(join(skill, 'missing.md'))).rejects.toMatchObject({
    code: 'MARKDOWN_NOT_FOUND',
  });
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    chmodSync(path, 0);
    try {
      await expect(read(path)).rejects.toMatchObject({ code: 'MARKDOWN_UNREADABLE' });
    } finally {
      chmodSync(path, 0o600);
    }
  }
  truncateSync(path, MAX_MARKDOWN_BYTES + 1);
  await expect(read(path)).rejects.toMatchObject({ status: 413 });
  codex.imageOutput = undefined;
  await expect(read(path)).rejects.toMatchObject({ status: 409 });
  codex.ready = false;
  writeFileSync(join(project, 'readme.md'), 'available');
  await expect(read('readme.md')).resolves.toMatchObject({ content: 'available' });
});

it('refuses redirected registries, linked manifests and a package in another private workspace', async () => {
  const { read, home, userHome, activate, service, codex } = await setup();
  const outside = join(userHome, 'unrelated');
  createSkill(join(outside, 'weekly'));
  mkdirSync(home, { recursive: true });
  symlinkSync(outside, join(home, 'skills'), 'dir');
  await expect(read(join(home, 'skills', 'weekly', 'SKILL.md'))).rejects.toMatchObject({
    status: 403,
  });
  const privateHome = join(userHome, 'alternate');
  const pkg = join(privateHome, 'skills', 'links');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'example.md'), '# Local');
  symlinkSync(join(pkg, 'example.md'), join(pkg, 'SKILL.md'));
  activate(privateHome);
  await expect(read(join(pkg, 'example.md'))).rejects.toMatchObject({ status: 403 });
  const op = await service.createThread(null, { clientOperationId: operationId() });
  const otherId = (op.result as { threadId: string }).threadId;
  const otherHome = codex.threads.get(otherId)!.cwd;
  createSkill(join(otherHome, 'skills', 'weekly'));
  activate(otherHome);
  await expect(read(join(otherHome, 'skills', 'weekly', 'SKILL.md'))).rejects.toMatchObject({
    status: 403,
  });
});

it('drops pending reads when the workspace or the active home changes during verification', async () => {
  const { read, home, custom, activate, service, directoryMatches } = await setup();
  const skill = join(home, 'skills', 'weekly');
  createSkill(skill);
  directoryMatches.mockImplementationOnce(async () => {
    activate(custom);
    return true;
  });
  await expect(read(join(skill, 'SKILL.md'))).rejects.toMatchObject({
    code: 'MARKDOWN_SKILL_UNAVAILABLE',
  });
  activate(home);
  directoryMatches.mockImplementationOnce(async () => {
    service.removeProject('project');
    return true;
  });
  await expect(read(join(skill, 'SKILL.md'))).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });
});
