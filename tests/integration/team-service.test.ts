import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { GatewayService } from '../../src/server/service.js';
import type { ThreadView } from '../../src/shared/types.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';

const user = { kind: 'user' } as const;
const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
});

async function setup() {
  const { logger, records } = captureLogger();
  const ctx = harness(logger, { withUnassigned: true });
  cleanup.push(ctx.close);
  const { service, codex } = ctx;
  const { teams } = service;
  const calls = new Map<string, string>();
  Object.assign(codex, { managedSessionCall: (_: string, id: string) => calls.get(id) });
  async function session(projectId: string | null) {
    const op = await service.createThread(projectId, { clientOperationId: operationId() });
    const { threadId } = op.result as { threadId: string };
    const turn = await service.startTurn(threadId, {
      clientOperationId: operationId(),
      text: 'fixture',
    });
    const callId = operationId();
    calls.set(callId, (turn.result as { turnId: string }).turnId);
    const caller = service.managedSessionCaller(threadId, callId, 'list_sessions', {})!;
    return { kind: 'agent' as const, ...caller };
  }
  const leader = await session('project');
  const first = await session(null);
  const second = await session(null);
  const toggle = (enabled: boolean) =>
    teams.execute(user, {
      type: 'setEnabled',
      requestKey: operationId(),
      expectedVersion: teams.status().version,
      enabled,
    });
  const roster = {
    leaderThreadId: leader.threadId,
    memberThreadIds: [first.threadId, second.threadId],
    name: 'PRIVATE_RELEASE',
  };
  await toggle(true);
  const created = await teams.execute(user, {
    type: 'createTeam',
    requestKey: operationId(),
    ...roster,
  });
  const teamId = created.teamId!;
  const assign = {
    type: 'createTask',
    requestKey: operationId(),
    teamId,
    title: 'PRIVATE_TASK',
    assigneeThreadId: first.threadId,
  } as const;
  const taskId = (await teams.execute(leader, assign)).taskId!;
  const deliver = {
    type: 'publishResult',
    requestKey: operationId(),
    teamId,
    taskId,
    expectedTaskVersion: 1,
    title: 'Release',
    summary: 'PRIVATE_RESULT',
  } as const;
  const update = {
    type: 'updateTask',
    requestKey: operationId(),
    teamId,
    taskId,
    expectedVersion: 1,
    nextStep: 'PRIVATE_NEXT',
  } as const;
  return {
    ...ctx,
    teams,
    records,
    first,
    second,
    leader,
    toggle,
    roster,
    assign,
    update,
    deliver,
    session,
    calls,
  };
}

it('isolates assignments, checks active calls and reauthorizes even identical lost-receipt retries', async () => {
  const { teams, leader, first, second, deliver, calls, assign, update, roster } = await setup();
  expect((await teams.read(second)).teams[0]).toMatchObject({ tasks: [], results: [] });
  const denied = { code: 'TEAM_FORBIDDEN' };
  await expect(teams.read({ ...first, assertCurrent: () => {} })).rejects.toMatchObject(denied);
  await expect(teams.read({ ...first, threadId: second.threadId })).rejects.toMatchObject({
    code: 'MCP_SESSION_REQUIRED',
  });
  await expect(teams.execute(second, deliver)).rejects.toMatchObject(denied);
  await expect(teams.execute(first, assign)).rejects.toMatchObject(denied);
  await expect(
    teams.execute(first, { ...deliver, source: { threadId: second.threadId, projectId: null } }),
  ).rejects.toMatchObject(denied);
  await expect(
    teams.execute(user, {
      ...update,
      waiting: {
        kind: 'user',
        reason: 'review',
        source: { threadId: first.threadId, projectId: 'project' },
      },
      status: 'blocked',
    }),
  ).rejects.toMatchObject(denied);
  const result = await teams.execute(first, deliver);
  expect(await teams.execute(first, deliver)).toMatchObject({ ...result, replayed: true });
  await teams.execute(leader, { ...update, assigneeThreadId: second.threadId });
  await expect(teams.execute(first, deliver)).rejects.toMatchObject(denied);
  expect((await teams.read(first)).teams[0]!.results).toEqual([]);
  await teams.execute(user, {
    ...roster,
    type: 'updateTeam',
    teamId: assign.teamId,
    expectedVersion: 1,
    memberThreadIds: [first.threadId],
    requestKey: operationId(),
  });
  expect((await teams.read(second)).teams).toEqual([]);
  await expect(teams.execute(second, update)).rejects.toMatchObject(denied);
  calls.delete(first.callId);
  await expect(teams.read(first)).rejects.toMatchObject({ code: 'MCP_SESSION_REQUIRED' });
});

it('checks each revision in the origin session and never shares a file grant with another agent', async () => {
  const { service, teams, first, second, leader, codex, deliver, records } = await setup();
  const cwd = codex.threads.get(first.threadId)!.cwd;
  const other = join(codex.threads.get(second.threadId)!.cwd, 'PRIVATE_OTHER.txt');
  const old = join(cwd, 'PRIVATE_OLD.txt');
  const latest = join(cwd, 'PRIVATE_NEW.txt');
  for (const path of [other, old, latest]) writeFileSync(path, 'PRIVATE_FILE');
  await service.previewAccess.save({
    mode: 'full',
    confirmFullAccess: true,
    directories: [],
    revision: service.previewAccess.version,
  });
  await expect(teams.execute(first, { ...deliver, filePath: other })).rejects.toMatchObject({
    code: 'TEAM_FILE_UNAVAILABLE',
  });
  const result = await teams.execute(first, { ...deliver, filePath: old });
  await teams.execute(first, {
    ...deliver,
    requestKey: operationId(),
    resultId: result.resultId,
    expectedVersion: 1,
    filePath: 'PRIVATE_NEW.txt',
  });
  const card = async (actor: typeof user | typeof leader) =>
    (await teams.read(actor)).teams[0]!.results[0]!;
  expect(await card(first)).toMatchObject({
    filePath: 'PRIVATE_NEW.txt',
    history: [{ filePath: old }],
  });
  expect(JSON.stringify(await card(leader))).not.toContain('.txt');
  rmSync(old);
  symlinkSync(other, old);
  const visible = await card(user);
  expect(visible).toMatchObject({
    filePath: 'PRIVATE_NEW.txt',
    history: [{ fileUnavailable: true, summary: deliver.summary }],
  });
  expect(JSON.stringify(visible)).not.toContain(old);
  codex.threads.get(first.threadId)!.archived = true;
  const stale = await teams.read(user);
  expect(stale.teams[0]!.members.find((m) => m.threadId === first.threadId)).toMatchObject({
    available: false,
    title: '',
  });
  expect(JSON.stringify(stale)).not.toContain('.txt');
  await expect(teams.read(first)).rejects.toMatchObject({ code: 'TEAM_FORBIDDEN' });
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it.each(['end', 'disable', 'maintenance', 'archive', 'shutdown', 'reassign'] as const)(
  'rejects a write interrupted by %s during metadata lookup',
  async (cause) => {
    const { service, teams, codex, first, second, toggle, update, calls } = await setup();
    const gate = deferred<ThreadView>();
    const latest = await codex.readThreadMetadata(first.threadId);
    vi.spyOn(codex, 'readThreadMetadata').mockReturnValueOnce(gate.promise);
    const pending = teams.execute(first, {
      ...update,
      status: 'blocked',
      waiting: { kind: 'user', reason: 'Review' },
    });
    if (cause === 'end') calls.delete(first.callId);
    if (cause === 'disable') {
      await toggle(false);
      await toggle(true);
    }
    if (cause === 'maintenance') service.setMaintenance(true, 'backup');
    if (cause === 'archive')
      codex.emit({ type: 'threadArchive', threadId: first.threadId, archived: true });
    if (cause === 'shutdown') await service.shutdown();
    if (cause === 'reassign')
      await teams.execute(user, {
        ...update,
        nextStep: 'changed',
        assigneeThreadId: second.threadId,
      });
    gate.resolve(latest);
    await expect(pending).rejects.toMatchObject({
      code: {
        end: 'MCP_SESSION_REQUIRED',
        disable: 'TEAM_VERSION_CONFLICT',
        maintenance: 'BACKUP_MAINTENANCE',
        archive: 'MCP_SESSION_REQUIRED',
        shutdown: 'GATEWAY_STOPPING',
        reassign: 'TEAM_FORBIDDEN',
      }[cause],
    });
    if (cause !== 'shutdown')
      expect(JSON.stringify(await teams.read(user))).not.toContain(update.nextStep);
  },
);

it('drops an in-flight snapshot when its assignment changes', async () => {
  const { teams, codex, first, second, update, deliver } = await setup();
  await teams.execute(first, deliver);
  const gate = deferred<ThreadView>();
  const latest = await codex.readThreadMetadata(first.threadId);
  vi.spyOn(codex, 'readThreadMetadata').mockReturnValueOnce(gate.promise);
  const pending = teams.read(first);
  await teams.execute(user, { ...update, assigneeThreadId: second.threadId });
  gate.resolve(latest);
  await expect(pending).rejects.toMatchObject({ code: 'TEAM_VERSION_CONFLICT' });
});

it('keeps five members across projects and private workspaces independent of model execution and restores data', async () => {
  const {
    directory,
    store,
    projects,
    service,
    teams,
    codex,
    roster,
    assign,
    update,
    deliver,
    first,
    session,
    toggle,
    records,
  } = await setup();
  const path = join(directory, 'release');
  mkdirSync(path);
  const project = projects.add({ path, name: 'Release' });
  const extra = await Promise.all([session(project.id), session(project.id), session('project')]);
  const before = {
    starts: codex.starts,
    steers: codex.steers,
    replies: codex.replies,
    resumes: codex.resumes,
  };
  await teams.execute(user, {
    ...roster,
    type: 'updateTeam',
    requestKey: operationId(),
    expectedVersion: 1,
    teamId: assign.teamId,
    memberThreadIds: [...roster.memberThreadIds, ...extra.map((m) => m.threadId)],
  });
  await Promise.all(
    [...roster.memberThreadIds.slice(1), ...extra.map((m) => m.threadId)].map((assigneeThreadId) =>
      teams.execute(user, { ...assign, requestKey: operationId(), assigneeThreadId }),
    ),
  );
  await teams.execute(first, deliver);
  for (let i = 1; i <= 20; i++)
    await teams.execute(first, {
      ...update,
      requestKey: operationId(),
      expectedVersion: i,
      status: 'in_progress',
      nextStep: String(i),
    });
  expect(teams.status()).toMatchObject({ unreadCount: 0, waitingCount: 0 });
  await toggle(false);
  expect(await teams.read(user)).toMatchObject({ enabled: false, teams: [], unreadCount: 0 });
  await expect(teams.execute(first, deliver)).rejects.toMatchObject({ code: 'TEAMS_DISABLED' });
  await expect(teams.read(first)).rejects.toMatchObject({ code: 'TEAMS_DISABLED' });
  expect(codex).toMatchObject(before);
  await service.shutdown();
  const restarted = new GatewayService({
    store,
    projects,
    codex,
    workspacesRoot: join(directory, 'workspaces'),
  });
  await codex.start();
  expect(restarted.teams.status().enabled).toBe(false);
  await restarted.teams.execute(user, {
    type: 'setEnabled',
    enabled: true,
    expectedVersion: restarted.teams.status().version,
    requestKey: operationId(),
  });
  const [team] = (await restarted.teams.read(user)).teams;
  expect(team!.members).toHaveLength(6);
  expect(team!.tasks).toHaveLength(5);
  expect(team!.results).toHaveLength(1);
  expect(team!.tasks.find((task) => task.id === deliver.taskId)).toMatchObject({
    status: 'in_progress',
    version: 21,
  });
  expect(codex).toMatchObject(before);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.committed',
      kind: 'publishResult',
      outcome: 'success',
      threadId: first.threadId,
    }),
  );
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
  await restarted.shutdown();
});

it('keeps the original reporting turn and command digest when a later turn retries a blocker', async () => {
  const { teams, service, codex, first, second, calls, update } = await setup();
  const block = {
    ...update,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'Review' },
  } as const;
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  const history = vi.spyOn(codex, 'readThread');
  const saved = await teams.execute(first, block);
  expect(metadata.mock.calls).toEqual([[first.threadId]]);
  expect(history).not.toHaveBeenCalled();
  const version = teams.status().version;
  const explicit = (threadId: string) => ({
    ...block,
    waiting: { ...block.waiting, source: { threadId, projectId: null } },
  });
  await expect(teams.execute(first, explicit(first.threadId))).rejects.toMatchObject({
    code: 'TEAM_REQUEST_CONFLICT',
  });
  await expect(teams.execute(first, explicit(second.threadId))).rejects.toMatchObject({
    code: 'TEAM_FORBIDDEN',
  });
  codex.complete(first.threadId, first.turnId);
  const next = await service.startTurn(first.threadId, {
    clientOperationId: operationId(),
    text: 'Retry',
  });
  const nextCall = operationId();
  calls.set(nextCall, (next.result as { turnId: string }).turnId);
  const retry = service.managedSessionCaller(first.threadId, nextCall, 'list_sessions', {})!;
  expect(retry.turnId).not.toBe(first.turnId);
  await expect(teams.execute(first, block)).rejects.toMatchObject({ code: 'MCP_SESSION_REQUIRED' });
  expect(await teams.execute({ kind: 'agent', ...retry }, block)).toEqual({
    ...saved,
    replayed: true,
  });
  expect(teams.status().version).toBe(version);
  expect((await teams.read(user)).teams[0]!.tasks[0]!.waiting?.source).toEqual({
    threadId: first.threadId,
    projectId: null,
    turnId: first.turnId,
  });
});

it('preserves exact blocker sources and never infers a reporting turn for the user', async () => {
  const { teams, first, update } = await setup();
  const waiting = { kind: 'user', reason: 'Review' } as const;
  const source = {
    threadId: first.threadId,
    projectId: null,
    turnId: 'original-turn',
    itemId: 'original-question',
  };
  const block = { ...update, status: 'blocked', waiting } as const;
  const stored = async () => (await teams.read(user)).teams[0]!.tasks[0]!.waiting?.source;
  await teams.execute(user, block);
  expect(await stored()).toBeUndefined();
  await teams.execute(user, {
    ...block,
    expectedVersion: 2,
    requestKey: operationId(),
    waiting: { ...waiting, source },
  });
  expect(await stored()).toEqual(source);
  await teams.execute(first, {
    ...block,
    expectedVersion: 3,
    requestKey: operationId(),
    waiting: { ...waiting, source: { ...source, itemId: 'other-question' } },
  });
  expect(await stored()).toEqual({ ...source, itemId: 'other-question' });
});

it('uses the reporting session for a blocker and lets the user remove it after the workspace disappears', async () => {
  const { teams, codex, first, second, roster, update, deliver } = await setup();
  const block = {
    ...update,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'PRIVATE_REASON' },
  } as const;
  const saved = await teams.execute(first, block);
  expect(await teams.execute(first, block)).toMatchObject({ ...saved, replayed: true });
  const task = (await teams.read(user)).teams[0]!.tasks[0]!;
  expect(task.waiting?.source).toEqual({
    threadId: first.threadId,
    projectId: null,
    turnId: first.turnId,
  });
  expect(teams.status().waitingCount).toBe(0);
  rmSync(codex.threads.get(first.threadId)!.cwd, { recursive: true });
  await expect(teams.execute(first, block)).rejects.toMatchObject({ code: 'TEAM_FORBIDDEN' });
  await expect(
    teams.execute(user, { ...update, expectedVersion: 2, assigneeThreadId: first.threadId }),
  ).rejects.toMatchObject({ code: 'TEAM_FORBIDDEN' });
  await teams.execute(user, {
    ...roster,
    type: 'updateTeam',
    teamId: deliver.teamId,
    expectedVersion: 1,
    memberThreadIds: [second.threadId],
    requestKey: operationId(),
  });
  const team = (await teams.read(user)).teams[0]!;
  expect(team.members.map((m) => m.threadId)).not.toContain(first.threadId);
  expect(team.tasks[0]).toMatchObject({
    assigneeThreadId: null,
    status: 'unassigned',
    waiting: null,
  });
  expect(teams.status().waitingCount).toBe(0);
});
