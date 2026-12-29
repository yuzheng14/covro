import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { GatewayService } from '../../src/server/service.js';
import { createApp } from '../../src/server/http.js';
import { parseConfig } from '../../src/server/config.js';
import type { ServerMessage, ThreadPage } from '../../src/shared/types.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId, threadView } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

const resources: ReturnType<typeof harness>[] = [];
function setup() {
  const logging = captureLogger();
  const ctx = harness(logging.logger);
  resources.push(ctx);
  return { ...ctx, ...logging };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const resource of resources.splice(0)) resource.close();
});

it('promotes cold second-page history by ID after restart without scanning pages, reading turns or acquiring a writer', async () => {
  const { service, codex, projects, store, project, records } = setup();
  const recent = { ...threadView('recent', project), updatedAt: 3 };
  const old = { ...threadView('old', project), updatedAt: 1, title: 'Private title' };
  const peer = { ...threadView('peer', project), updatedAt: 2, title: old.title };
  const list = vi
    .spyOn(codex, 'listThreads')
    .mockImplementation(async (_cwd, cursor, _archived, _search, ids?: string[]) => {
      if (ids) return { data: [old, peer].filter((row) => ids.includes(row.id)), nextCursor: null };
      return cursor === 'page-two'
        ? { data: [peer, old], nextCursor: null }
        : { data: [recent], nextCursor: 'page-two' };
    });
  const read = vi.spyOn(codex, 'readThread');
  const detail = vi.spyOn(codex, 'readThreadMetadata');
  await service.listThreadSummaries('project', 'page-two');
  const events: ServerMessage[] = [];
  service.subscribeOverview((event) => events.push(event));
  const pinned = await service.setThreadPinned(old.id, true);
  expect(await service.setThreadPinned(old.id, true)).toEqual(pinned);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    kind: 'threadSummary',
    cursor: pinned.cursor,
    payload: { id: old.id, pinnedAt: expect.any(Number), updatedAt: 1 },
  });
  expect(records.filter((row) => row.event === 'thread.pin_changed')).toMatchObject([
    { threadId: old.id, state: 'pinned' },
  ]);
  expect(JSON.stringify(records)).not.toContain(old.title);
  expect(service.projection.get(old.id)).toBeUndefined();
  await service.shutdown();
  await codex.start();
  const restarted = new GatewayService({ store, projects, codex });
  try {
    list.mockClear();
    const first = await restarted.listThreadSummaries('project');
    expect(first.nextCursor).toBe('page-two');
    expect(first.data.map((row) => row.id)).toEqual(['old', 'recent']);
    expect(first.data[0]).toEqual(pinned.summary);
    const cwd = projects.get('project').canonicalRoot;
    expect(list.mock.calls).toEqual([
      [cwd, undefined, false],
      [cwd, undefined, false, undefined, ['old']],
    ]);
    const second = await restarted.listThreadSummaries('project', first.nextCursor!);
    expect(second.nextCursor).toBeNull();
    expect(second.data.some((row) => row.id === peer.id && !row.pinnedAt)).toBe(true);
    expect(list).toHaveBeenCalledTimes(3);
    expect(read).not.toHaveBeenCalled();
    expect(detail).not.toHaveBeenCalled();
    expect(codex.resumes).toBe(0);
    await restarted.setThreadPinned(old.id, false);
    expect((await restarted.listThreadSummaries('project')).data).toMatchObject([{ id: 'recent' }]);
  } finally {
    await restarted.shutdown();
  }
});

it('keeps multiple pins ordered across both rename sequences, unread state, live updates and archive', async () => {
  const { service, codex, session, other, call, store } = await setupManaged();
  const first = session.threadId;
  const second = other.threadId;
  const marker = store.activeForThread(second);
  await service.changeThreadReadState(second, 'unread');
  const before = (await service.listThreadSummaries('project')).data.find(
    (row) => row.id === second,
  )!;
  expect(before.unreadMarkId).toBeTruthy();
  await call('rename_session', { name: 'Release coordinator' });
  const pinned = await service.setThreadPinned(first, true);
  const newest = await service.setThreadPinned(second, true);
  expect(newest.summary).toMatchObject(before);
  expect(newest.summary.pinnedAt).toBeGreaterThan(pinned.summary.pinnedAt!);
  expect(store.activeForThread(second)).toEqual(marker);
  const target = { target_thread_id: second, name: 'Keyboard checks' };
  expect(await call('rename_session', target)).toMatchObject({
    structuredContent: { status: 'acknowledged' },
  });
  expect((await service.listThreadSummaries('project')).data).toMatchObject([
    {
      id: second,
      pinnedAt: newest.summary.pinnedAt,
      title: target.name,
      unreadMarkId: before.unreadMarkId,
    },
    { id: first, pinnedAt: pinned.summary.pinnedAt, title: 'Release coordinator' },
  ]);
  expect((await call('list_sessions', { query: 'not a match' })).structuredContent).toMatchObject({
    sessions: [],
  });
  codex.complete(second, other.turnId);
  await service.setThreadArchived(second, { clientOperationId: operationId(), archived: true });
  expect((await service.listThreadSummaries('project')).data.map((row) => row.id)).toEqual([first]);
  expect(
    (await service.listThreadSummaries('project', undefined, true)).data[0],
  ).not.toHaveProperty('pinnedAt');
  await expect(service.setThreadPinned(second, true)).rejects.toMatchObject({
    code: 'THREAD_ARCHIVED',
  });
  await service.setThreadArchived(second, { clientOperationId: operationId(), archived: false });
  expect(
    (await service.listThreadSummaries('project')).data.find((row) => row.id === second),
  ).not.toHaveProperty('pinnedAt');
});

it('rejects a stale archive lookup and an out-of-scope row, and keeps the ordinary page on index failure', async () => {
  const { service, codex, project, directory, records } = setup();
  const old = threadView('old', project);
  const peer = threadView('peer', project);
  codex.threads.set(old.id, old);
  codex.threads.set(peer.id, peer);
  await service.listThreadSummaries('project');
  const gate = deferred<ThreadPage>();
  const list = vi.spyOn(codex, 'listThreads').mockReturnValueOnce(gate.promise);
  const pin = service.setThreadPinned(old.id, true);
  codex.emit({ type: 'threadArchive', threadId: old.id, archived: true });
  gate.resolve({ data: [old], nextCursor: null });
  await expect(pin).rejects.toMatchObject({ code: 'THREAD_BUSY' });
  const outside = join(directory, 'outside');
  mkdirSync(outside);
  list.mockResolvedValueOnce({ data: [{ ...peer, cwd: outside }], nextCursor: null });
  await expect(service.setThreadPinned(peer.id, true)).rejects.toMatchObject({
    code: 'PROJECT_OWNERSHIP',
  });
  await service.setThreadPinned(peer.id, true);
  list
    .mockResolvedValueOnce({ data: [old], nextCursor: 'next' })
    .mockRejectedValueOnce(new Error('Private lookup error'));
  expect(await service.listThreadSummaries('project')).toMatchObject({
    data: [{ id: old.id }],
    nextCursor: 'next',
  });
  expect(records).toContainEqual(expect.objectContaining({ event: 'thread.pin_lookup_failed' }));
  expect(JSON.stringify(records)).not.toContain('Private');
});

it('validates HTTP pin mutations and leaves no changed state or success log after storage failure', async () => {
  const { service, codex, db, records, project, directory } = setup();
  const config = parseConfig(
    {
      projects: [{ id: 'project', name: 'Test', path: project }],
      dataDir: join(directory, 'data'),
    },
    join(directory, 'config.json'),
  );
  const app = createApp({ service, config, staticDir: directory });
  const post = (body: unknown, origin = config.publicOrigin[0]) =>
    app.request('http://127.0.0.1:8787/api/threads/old/pin', {
      method: 'POST',
      headers: { Origin: origin!, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  for (const invalid of [{}, { pinned: 'true' }, { pinned: true, projectId: 'another' }])
    expect((await post(invalid)).status).toBe(400);
  expect((await post({ pinned: true }, 'https://example.org')).status).toBe(403);
  expect((await post({ pinned: true })).status).toBe(404);
  codex.threads.set('old', threadView('old', project));
  await service.listThreadSummaries('project');
  db.database.$client.exec(
    `CREATE TRIGGER reject_pin BEFORE INSERT ON preferences BEGIN SELECT RAISE(ABORT, 'Private error'); END;`,
  );
  expect((await post({ pinned: true })).status).toBe(500);
  expect((await service.listThreadSummaries('project')).data[0]).not.toHaveProperty('pinnedAt');
  expect(records).toContainEqual(
    expect.objectContaining({ event: 'thread.pin_failed', threadId: 'old' }),
  );
  expect(records.some((row) => row.event === 'thread.pin_changed')).toBe(false);
  expect(JSON.stringify(records)).not.toContain('Private');
});

it('scopes same-title pins to the owning project and rejects a removed project', async () => {
  const { projects, directory, codex, project, service } = setup();
  const path = join(directory, 'other');
  mkdirSync(path);
  const other = projects.add({ path, name: 'Other' });
  codex.threads.set('one', { ...threadView('one', project), title: 'Release' });
  codex.threads.set('two', { ...threadView('two', path), title: 'Release' });
  await service.listThreadSummaries('project');
  await service.listThreadSummaries(other.id);
  await service.setThreadPinned('one', true);
  const list = vi.spyOn(codex, 'listThreads');
  const second = await service.listThreadSummaries(other.id);
  expect(second.data).toMatchObject([{ id: 'two' }]);
  expect(second.data[0]).not.toHaveProperty('pinnedAt');
  expect(list).toHaveBeenCalledTimes(1);
  expect((await service.listThreadSummaries('project')).data).toMatchObject([
    { id: 'one', pinnedAt: expect.any(Number) },
  ]);
  projects.remove('project');
  await expect(service.setThreadPinned('one', false)).rejects.toMatchObject({
    code: 'PROJECT_NOT_FOUND',
  });
  await expect(service.listThreadSummaries('project')).rejects.toMatchObject({
    code: 'PROJECT_NOT_FOUND',
  });
});
