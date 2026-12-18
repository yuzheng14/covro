import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { GatewayService } from '../../src/server/service.js';
import { assignmentMessage } from '../../src/server/teams/dispatch.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { sessionMessages } from '../../src/server/db/schema.js';
import { AppError } from '../../src/shared/errors.js';
import { SESSION_MESSAGE_MAX_LENGTH } from '../../src/shared/session-message.js';
import type { TeamDispatchCommand } from '../../src/shared/teams.js';
import type { TurnView } from '../../src/shared/types.js';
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
  const { service, codex, db } = ctx;
  const { teams } = service;
  const managed = new Map<string, string>();
  Object.assign(codex, { managedSessionCall: (_: string, id: string) => managed.get(id) });
  const start = async (threadId: string) => {
    const op = await service.startTurn(threadId, {
      clientOperationId: operationId(),
      text: 'Existing input',
    });
    const callId = operationId();
    managed.set(callId, (op.result as { turnId: string }).turnId);
    return {
      kind: 'agent' as const,
      ...service.managedSessionCaller(threadId, callId, 'list_sessions', {})!,
    };
  };
  for (const scope of ['project', null, 'project'])
    await service.createThread(scope, { clientOperationId: operationId() });
  const [leaderThreadId, target, other] = [...codex.threads.keys()] as [string, string, string];
  const toggle = (enabled: boolean) =>
    teams.execute(user, {
      type: 'setEnabled',
      requestKey: operationId(),
      expectedVersion: teams.status().version,
      enabled,
    });
  await toggle(true);
  const { teamId } = await teams.execute(user, {
    type: 'createTeam',
    name: 'PRIVATE_TEAM',
    requestKey: operationId(),
    leaderThreadId,
    memberThreadIds: [target, other],
  });
  const create = async (): Promise<TeamDispatchCommand> => {
    const { taskId } = await teams.execute(user, {
      type: 'createTask',
      requestKey: operationId(),
      teamId: teamId!,
      assigneeThreadId: target,
      title: 'PRIVATE_TASK',
      deliverable: 'PRIVATE_OUTPUT',
      nextStep: 'PRIVATE_STEP',
    });
    return {
      type: 'dispatchTask',
      teamId: teamId!,
      taskId: taskId!,
      requestKey: operationId(),
      expectedVersion: 1,
    };
  };
  const command = await create();
  const dispatch = (caller: typeof user | Awaited<ReturnType<typeof start>> = user) =>
    teams.execute(caller, command);
  const snapshot = async (gateway = service) =>
    (await gateway.teams.read(user)).teams[0]!.tasks[0]!;
  const changes = () => db.database.$client.prepare('SELECT total_changes()').pluck().get();
  return {
    ...ctx,
    teams,
    records,
    start,
    managed,
    toggle,
    leaderThreadId,
    target,
    other,
    command,
    dispatch,
    snapshot,
    changes,
    create,
  };
}

it('reserves once across concurrent sends, preserves user authorship and separates acceptance', async () => {
  const { codex, db, store, target, start, dispatch, teams, command, snapshot, records } =
    await setup();
  const gate = deferred<TurnView>();
  const entered = deferred<TurnView>();
  codex.startGate = gate;
  codex.onStart = (_, turn) => entered.resolve(turn);
  const rpc = vi.spyOn(codex, 'startTurn');
  const sending = dispatch();
  const turn = await entered.promise;
  const duplicate = await dispatch();
  expect(duplicate).toMatchObject({
    replayed: true,
    dispatch: { status: 'pending', accepted: false },
  });
  await expect(
    teams.execute(user, {
      ...command,
      expectedVersion: duplicate.version,
      requestKey: operationId(),
    }),
  ).rejects.toMatchObject({ status: 409 });
  gate.resolve(turn);
  const receipt = await sending;
  const id = receipt.dispatch!.operationId;
  expect(receipt).toMatchObject({
    replayed: false,
    dispatch: { status: 'delivered', assigneeThreadId: target, accepted: false, turnId: turn.id },
  });
  expect(receipt.dispatch!.operationId).toBe(duplicate.dispatch!.operationId);
  expect(store.get(id)).toMatchObject({ kind: 'turn.start', target, state: 'acknowledged' });
  expect(db.database.select().from(sessionMessages).all()).toEqual([]);
  expect(rpc).toHaveBeenCalledTimes(1);
  const [, , text, settings, images, skills, clientId] = rpc.mock.calls[0]!;
  expect(settings).toBeUndefined();
  expect(images).toBeUndefined();
  expect(skills).toBeUndefined();
  expect(clientId).toBe(id);
  for (const field of [
    command.teamId,
    command.taskId,
    'PRIVATE_TASK',
    'PRIVATE_OUTPUT',
    'PRIVATE_STEP',
  ])
    expect(text).toContain(field);
  expect(text).not.toContain('Agent message');
  expect((await snapshot()).status).toBe('assigned');
  expect((await dispatch()).replayed).toBe(true);
  await expect(
    teams.execute(user, { ...command, expectedVersion: receipt.version }),
  ).rejects.toMatchObject({ status: 409 });
  expect(codex.starts).toBe(1);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.dispatch_finished',
      operationId: id,
      threadId: target,
      outcome: 'delivered',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
  codex.complete(target, turn.id);
  codex.startGate = undefined;
  const owner = await start(target);
  await teams.execute(owner, {
    ...command,
    type: 'updateTask',
    requestKey: operationId(),
    expectedVersion: receipt.version,
    status: 'in_progress',
  });
  expect((await snapshot()).dispatch?.accepted).toBe(true);
});

it('attributes a Leader answer even when a user sends the assignment', async () => {
  const { teams, command, start, leaderThreadId, target, codex, records } = await setup();
  const leader = await start(leaderThreadId);
  const waiting = await teams.execute(user, {
    ...command,
    type: 'updateTask',
    requestKey: operationId(),
    status: 'blocked',
    waiting: { kind: 'user', audience: 'leader', reason: 'PRIVATE_QUESTION' },
  });
  const decision = await teams.execute(leader, {
    ...command,
    type: 'decideTask',
    expectedVersion: waiting.version!,
    requestKey: operationId(),
    answer: 'PRIVATE_ANSWER',
  });
  expect(codex.threads.get(target)!.turns).toHaveLength(0);
  await teams.execute(user, { ...command, expectedVersion: decision.version! });
  const text = codex.threads.get(target)!.turns[0]!.items[0]!.text!;
  expect(text).toContain(`Decision from team leader (${leaderThreadId}): PRIVATE_ANSWER`);
  expect(text).not.toContain('Decision from user');
  expect(text).not.toContain('Agent message');
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('keeps question guidance, attribution and complete answers ahead of long optional details', async () => {
  const { snapshot } = await setup();
  const decision = { version: 2, question: 'Question', answer: 'A'.repeat(2000) };
  const task = {
    ...(await snapshot()),
    id: 'T'.repeat(256),
    title: 'X'.repeat(300),
    decisionPending: true,
    deliverable: '🌱'.repeat(1000),
    nextStep: 'N'.repeat(2000),
  };
  const teamId = 'G'.repeat(256);
  const threadId = 'L'.repeat(256);
  const text = assignmentMessage(teamId, {
    ...task,
    decisions: [{ ...decision, answeredBy: { kind: 'agent', threadId } }],
  });
  expect(text.length).toBeLessThanOrEqual(SESSION_MESSAGE_MAX_LENGTH);
  expect(text.endsWith('🌱…')).toBe(true);
  expect(text.startsWith('Covro Teams · ' + task.title + '\n')).toBe(true);
  const guidance = text.slice(0, text.indexOf('Decision from'));
  for (const field of [
    'list_team_tasks',
    'ask the team leader first',
    'update_team_task with status=blocked and waiting.kind=user',
    'context, question, impact, options and recommendation',
    'Do not send routine questions directly to the user',
    'normal channels for permissions, secrets and approvals',
    'never grants user authorization',
    teamId,
    task.id,
  ])
    expect(guidance).toContain(field);
  expect(text).toContain(`Decision from team leader (${threadId}): ${decision.answer}`);
  const legacy = assignmentMessage(teamId, { ...task, decisions: [decision] });
  expect(legacy).toContain('Decision (author unknown): ' + decision.answer);
  expect(legacy).not.toContain('Decision from user');
});

it('uses authenticated Leader provenance and blocks member sends, spoofing and stale calls', async () => {
  const {
    codex,
    db,
    target,
    leaderThreadId,
    other,
    dispatch,
    start,
    managed,
    command,
    teams,
    service,
  } = await setup();
  const leader = await start(leaderThreadId);
  const member = await start(other);
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  await expect(dispatch(member)).rejects.toMatchObject({ code: 'TEAM_FORBIDDEN' });
  await expect(dispatch({ ...leader, callId: member.callId })).rejects.toMatchObject({
    code: 'TEAM_FORBIDDEN',
  });
  await expect(dispatch({ ...leader, turnId: member.turnId })).rejects.toMatchObject({
    code: 'TEAM_FORBIDDEN',
  });
  await expect(dispatch({ ...leader, assertCurrent: () => {} })).rejects.toMatchObject({
    code: 'TEAM_FORBIDDEN',
  });
  await expect(
    teams.execute({ ...member, threadId: leaderThreadId }, command),
  ).rejects.toMatchObject({ code: 'MCP_SESSION_REQUIRED' });
  expect(metadata).not.toHaveBeenCalled();
  const sent = await dispatch(leader);
  expect(sent.dispatch).toMatchObject({ status: 'delivered', accepted: false });
  expect(db.database.select().from(sessionMessages).all()).toMatchObject([
    {
      operationId: sent.dispatch!.operationId,
      sourceThreadId: leaderThreadId,
      sourceTurnId: leader.turnId,
      sourceCallId: leader.callId,
      targetThreadId: target,
    },
  ]);
  expect(codex.threads.get(target)!.turns[0]!.items[0]!.text).toContain('Agent message');
  expect((await service.getThread(target)).turns[0]!.items[0]!.sessionMessage).toMatchObject({
    kind: 'agent',
    sourceThreadId: leaderThreadId,
    direction: 'incoming',
  });
  expect((await dispatch(leader)).replayed).toBe(true);
  managed.delete(leader.callId);
  await expect(dispatch(leader)).rejects.toMatchObject({ code: 'MCP_SESSION_REQUIRED' });
  expect(codex).toMatchObject({ starts: 3, steers: 0, replies: 0 });
});

it('queues for the verified active turn and checks exact native evidence without mutating storage', async () => {
  const { codex, target, start, store, dispatch, changes, snapshot } = await setup();
  const owner = await start(target);
  const rpc = vi.spyOn(codex, 'steerTurn');
  const receipt = await dispatch();
  const id = receipt.dispatch!.operationId;
  expect(store.get(id)).toMatchObject({ kind: 'turn.steer', target });
  expect(rpc).toHaveBeenCalledWith(
    target,
    owner.turnId,
    expect.stringContaining('PRIVATE_TASK'),
    undefined,
    id,
  );
  expect(receipt.dispatch).toMatchObject({
    turnId: owner.turnId,
    status: 'queued',
    accepted: false,
  });
  const before = changes();
  const turn = codex.threads.get(target)!.turns[0]!;
  const item = {
    id: 'native',
    type: 'userMessage',
    clientId: id,
    text: rpc.mock.calls[0]![2],
  } as const;
  turn.items.push({ ...item, clientId: 'unrelated' });
  codex.threads.get(target)!.turns.push({ ...turn, id: 'wrong-turn', items: [item] });
  expect((await dispatch()).dispatch?.status).toBe('queued');
  const scoped = vi.fn(async () => turn.items);
  Object.assign(codex, { readThreadTurnItems: scoped });
  turn.items.push(item);
  expect((await snapshot()).dispatch).toMatchObject({ status: 'delivered', accepted: false });
  expect(scoped).toHaveBeenCalledWith(target, owner.turnId);
  expect((await dispatch()).dispatch?.status).toBe('delivered');
  expect(changes()).toBe(before);
  expect(store.pendingMessages(target).some((m) => m.id === id)).toBe(true);
  expect(codex).toMatchObject({ starts: 1, steers: 1, resumes: 0, replies: 0, interrupts: 0 });
});

it('recovers an uncertain start across restart by native identity alone, without resuming or redelivery', async () => {
  const {
    codex,
    service,
    target,
    store,
    dispatch,
    snapshot,
    directory,
    projects,
    changes,
    command,
    records,
  } = await setup();
  const send = codex.startTurn.bind(codex);
  vi.spyOn(codex, 'startTurn').mockImplementationOnce(async (...args) => {
    await send(...args);
    throw new Error('PRIVATE_LOST_RESPONSE');
  });
  const { dispatch: d } = await dispatch();
  expect(d).toMatchObject({ status: 'unknown', accepted: false });
  const item = codex.threads.get(target)!.turns[0]!.items[0]!;
  item.clientId = 'other';
  expect((await snapshot()).dispatch?.status).toBe('unknown');
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.dispatch_finished',
      operationId: d!.operationId,
      outcome: 'unknown',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
  await service.shutdown();
  const restarted = new GatewayService({
    store,
    projects,
    codex,
    workspacesRoot: join(directory, 'workspaces'),
  });
  await codex.start();
  const before = changes();
  item.clientId = d!.operationId;
  const latest = await restarted.teams.execute(user, command);
  expect(latest).toMatchObject({
    replayed: true,
    dispatch: { status: 'delivered', accepted: false, operationId: item.clientId },
  });
  expect((await snapshot(restarted)).dispatch?.status).toBe('delivered');
  expect(changes()).toBe(before);
  expect(store.get(item.clientId!)?.state).toBe('unknown');
  expect(codex).toMatchObject({ starts: 1, steers: 0, resumes: 0 });
  await restarted.shutdown();
});

it('rejects an old reservation during submission and never redirects its content to the replacement', async () => {
  const { service, teams, target, other, command, codex, dispatch, snapshot } = await setup();
  const entered = deferred<void>();
  const gate = deferred<void>();
  const start = service.startTurn.bind(service);
  vi.spyOn(service, 'startTurn').mockImplementationOnce(async (...args) => {
    entered.resolve();
    await gate.promise;
    return start(...args);
  });
  const pending = dispatch();
  await entered.promise;
  const reserved = await snapshot();
  expect(reserved.dispatch).toMatchObject({ assigneeThreadId: target, status: 'pending' });
  const change = await teams.execute(user, {
    ...command,
    type: 'updateTask',
    requestKey: operationId(),
    expectedVersion: reserved.version,
    assigneeThreadId: other,
  });
  gate.resolve();
  await expect(pending).rejects.toMatchObject({ status: 409 });
  await expect(dispatch()).rejects.toMatchObject({ status: 409 });
  expect((await snapshot()).dispatch).toBeUndefined();
  expect(codex).toMatchObject({ starts: 0, steers: 0 });
  const fresh = await teams.execute(user, {
    ...command,
    expectedVersion: change.version,
    requestKey: operationId(),
  });
  expect(fresh.dispatch).toMatchObject({
    status: 'delivered',
    assigneeThreadId: other,
    accepted: false,
  });
  expect(codex.threads.get(target)!.turns).toHaveLength(0);
  expect(codex.threads.get(other)!.turns).toHaveLength(1);
});

it.each(['disabled', 'maintenance', 'archived', 'revoked'] as const)(
  'rechecks %s at the last user submission boundary',
  async (cause) => {
    const { service, teams, target, toggle, command, codex } = await setup();
    const start = service.startTurn.bind(service);
    let revoked = false;
    vi.spyOn(service, 'startTurn').mockImplementationOnce(async (...args) => {
      if (cause === 'revoked') revoked = true;
      if (cause === 'disabled') {
        await toggle(false);
        await toggle(true);
      }
      if (cause === 'maintenance') service.setMaintenance(true, 'backup');
      if (cause === 'archived')
        codex.emit({ type: 'threadArchive', threadId: target, archived: true });
      return start(...args);
    });
    const request = {
      ...user,
      assertCurrent: () => {
        if (revoked) throw new AppError('UNAUTHENTICATED', 'revoked', 401);
      },
    };
    await expect(teams.execute(request, command)).rejects.toMatchObject({
      code: {
        revoked: 'UNAUTHENTICATED',
        disabled: 'TEAM_VERSION_CONFLICT',
        maintenance: 'BACKUP_MAINTENANCE',
        archived: 'TEAM_FORBIDDEN',
      }[cause],
    });
    expect(codex).toMatchObject({ starts: 0, steers: 0, replies: 0 });
  },
);

it('honors compatibility checks and requires a new explicit request after confirmed failure', async () => {
  const { codex, teams, dispatch, command, records } = await setup();
  codex.compatibility = 'unverified';
  const failed = await dispatch();
  expect(failed.dispatch?.status).toBe('failed');
  codex.compatibility = 'verified';
  expect((await dispatch()).dispatch?.status).toBe('failed');
  expect(codex.starts).toBe(0);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.dispatch_interrupted',
      errorCode: 'COMPATIBILITY_CONFIRMATION_REQUIRED',
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({ event: 'teams.dispatch_finished', outcome: 'failed' }),
  );
  const retried = await teams.execute(user, {
    ...command,
    requestKey: operationId(),
    expectedVersion: failed.version,
  });
  expect(retried.dispatch?.status).toBe('delivered');
  expect(codex.starts).toBe(1);
});

it('does not send again after a crash between reservation and submission', async () => {
  const { db, command, dispatch, codex, changes, snapshot } = await setup();
  const storage = new TeamsStore(db.database);
  const members = storage.read(user).teams[0]!.members.map((m) => ({ ...m, available: true }));
  const reserved = storage.reserveDispatch(user, command, members);
  const before = changes();
  expect(await dispatch()).toMatchObject({
    replayed: true,
    dispatch: { operationId: reserved.dispatch.operationId, status: 'unknown' },
  });
  expect((await snapshot()).dispatch?.status).toBe('unknown');
  expect(changes()).toBe(before);
  expect(codex).toMatchObject({ starts: 0, steers: 0, resumes: 0 });
});

it('never downgrades a lost finish into another send, including a concurrent receipt read', async () => {
  const { codex, teams, dispatch, changes, snapshot, command } = await setup();
  const failed = vi.spyOn(TeamsStore.prototype, 'finishDispatch').mockImplementationOnce(() => {
    throw new AppError('TEAM_STORAGE_FAILED', 'write failed', 500);
  });
  await expect(dispatch()).rejects.toMatchObject({ code: 'TEAM_STORAGE_FAILED' });
  const before = changes();
  const original = await snapshot();
  expect(original.dispatch?.status).toBe('delivered');
  const receipt = await dispatch();
  expect(receipt).toMatchObject({ replayed: true, dispatch: original.dispatch });
  expect(changes()).toBe(before);
  await expect(
    teams.execute(user, {
      ...command,
      requestKey: operationId(),
      expectedVersion: original.version,
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(failed).toHaveBeenCalledTimes(1);
  expect(codex.starts).toBe(1);
});

it('does not submit when milestone evidence is withdrawn after reservation', async () => {
  const { service, teams, command, create, codex } = await setup();
  const upstream = await create();
  await teams.execute(user, {
    ...upstream,
    type: 'updateTask',
    requestKey: operationId(),
    evidence: [{ milestone: 'merged', url: 'https://example.org/1' }],
  });
  const dependent = await teams.execute(user, {
    ...command,
    type: 'updateTask',
    requestKey: operationId(),
    dependencies: [{ milestone: 'merged', taskId: upstream.taskId }],
  });
  const start = service.startTurn.bind(service);
  vi.spyOn(service, 'startTurn').mockImplementationOnce(async (...args) => {
    await teams.execute(user, {
      ...upstream,
      type: 'updateTask',
      requestKey: operationId(),
      expectedVersion: 2,
      evidence: [],
    });
    return start(...args);
  });
  const receipt = await teams.execute(user, { ...command, expectedVersion: dependent.version });
  expect(receipt.dispatch?.status).toBe('failed');
  expect(codex).toMatchObject({ starts: 0, steers: 0 });
});

it('discards a stale native receipt when the task moves during the lookup', async () => {
  const { target, other, teams, dispatch, snapshot, command, start, codex } = await setup();
  await start(target);
  const sent = await dispatch();
  const entered = deferred<void>();
  const gate = deferred<TurnView['items']>();
  Object.assign(codex, {
    readThreadTurnItems: async () => {
      entered.resolve();
      return gate.promise;
    },
  });
  const pending = dispatch();
  await entered.promise;
  await teams.execute(user, {
    ...command,
    type: 'updateTask',
    requestKey: operationId(),
    expectedVersion: sent.version,
    assigneeThreadId: other,
  });
  gate.resolve([{ type: 'userMessage', id: 'native', clientId: sent.dispatch!.operationId }]);
  await expect(pending).rejects.toMatchObject({ status: 409 });
  expect((await snapshot()).dispatch).toBeUndefined();
  expect(codex.steers).toBe(1);
});
