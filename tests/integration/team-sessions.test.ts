import { join } from 'node:path';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamSessions } from '../../src/server/teams/sessions.js';
import { WorkspaceRegistry } from '../../src/server/workspaces.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId, threadView } from './domain-helpers.js';

const close: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const fn of close.splice(0)) fn();
});

function setup() {
  const { records, logger } = captureLogger();
  const h = harness(logger, { withUnassigned: true });
  close.push(h.close);
  const workspaces = new WorkspaceRegistry(
    h.db.database,
    h.projects,
    join(h.directory, 'workspaces'),
  );
  const state = { revision: 0, excluded: [] as string[] };
  const sessions = new TeamSessions({
    codex: h.codex,
    store: h.store,
    workspaces,
    logger,
    archiveVersion: () => state.revision,
    referenceScope: (cwd) => ({ cwd, excluded: [...state.excluded] }),
  });
  return { ...h, sessions, records, state };
}

it('requires a saved local link and a matching live header without claiming the session', async () => {
  const { codex, project, sessions, service, store } = setup();
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  const thread = threadView('imported', project);
  codex.threads.set(thread.id, thread);
  expect(await sessions.resolve(thread.id)).toBeUndefined();
  expect(metadata).not.toHaveBeenCalled();
  await service.listThreads('project');
  const link = store.getThreadLink(thread.id);
  thread.title = 'Live title';
  const proof = await sessions.resolve(thread.id);
  expect(proof?.member).toEqual({
    threadId: thread.id,
    projectId: 'project',
    title: thread.title,
    available: true,
  });
  for (const patch of [
    { id: 'other' },
    { archived: true },
    { source: 'other' },
    { cwd: join(project, 'other') },
  ]) {
    if (patch.cwd) mkdirSync(patch.cwd);
    metadata.mockResolvedValueOnce({ ...thread, ...patch });
    expect(await sessions.resolve(thread.id)).toBeUndefined();
  }
  expect(store.getThreadLink(thread.id)).toEqual(link);
  expect(codex).toMatchObject({ starts: 0, resumes: 0, steers: 0 });
});

it('invalidates a late lookup on archive or runtime change and redacts upstream failures', async () => {
  const { codex, sessions, project, state, records } = setup();
  const thread = await codex.createThread(project);
  const gate = deferred<typeof thread>();
  const metadata = vi.spyOn(codex, 'readThreadMetadata').mockReturnValueOnce(gate.promise);
  const pending = sessions.resolve(thread.id);
  state.revision++;
  gate.resolve(thread);
  expect(await pending).toBeUndefined();
  const proof = await sessions.resolve(thread.id);
  expect(proof?.current()).toBe(true);
  codex.epoch = 'another';
  expect(proof?.current()).toBe(false);
  metadata.mockRejectedValueOnce(new Error('SECRET history'));
  expect(await sessions.resolve(thread.id)).toBeUndefined();
  expect(records).toContainEqual(expect.objectContaining({ event: 'teams.session_unavailable' }));
  expect(JSON.stringify(records)).not.toContain('SECRET');
});

it('isolates two unassigned workspaces and rejects aliases, escaped paths and later exclusions', async () => {
  const { service, codex, sessions, state } = setup();
  for (let i = 0; i < 2; i++)
    await service.createThread(null, { clientOperationId: operationId() });
  const first = codex.threads.get('thread-1')!;
  const second = codex.threads.get('thread-2')!;
  const own = join(first.cwd, 'result.txt');
  const other = join(second.cwd, 'result.txt');
  writeFileSync(own, 'one');
  writeFileSync(other, 'two');
  symlinkSync(other, join(first.cwd, 'alias.txt'));
  const proof = (await sessions.resolve(first.id))!;
  expect(proof.member.projectId).toBeNull();
  for (const path of [other, 'alias.txt', '../result.txt', 'missing.txt', 'file://' + other])
    expect((await proof.file(path))()).toBe(false);
  expect((await proof.file(own))()).toBe(true);
  const valid = await proof.file('result.txt');
  expect(valid()).toBe(true);
  state.excluded.push(first.cwd);
  expect(valid()).toBe(false);
  first.cwd = second.cwd;
  expect(await sessions.resolve(first.id)).toBeUndefined();
});
