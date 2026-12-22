import { registerTeamTools } from '../../src/server/mcp/team-tools.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, expect, it, vi } from 'vitest';
import { CodexError } from '../../src/codex/transport.js';
import type { ToolOutputTurn } from '../../src/codex/types.js';
import { openDatabase } from '../../src/server/db/index.js';
import { OperationStore } from '../../src/server/db/operations.js';
import {
  backgroundTasks,
  operations,
  pendingUserMessages,
  sessionMessages,
} from '../../src/server/db/schema.js';
import { GatewayService } from '../../src/server/service.js';
import {
  registerTeamReview,
  reviewOperation,
  type ReviewJob,
} from '../../src/server/teams/review-store.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import type { TeamCommand } from '../../src/shared/teams.js';
import { MODEL_CAPACITY_MESSAGE } from '../../src/shared/turn-errors.js';
import type { ThreadView, TurnView } from '../../src/shared/types.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';

const user = { kind: 'user' } as const;
const advance = (ms = 300) => vi.advanceTimersByTimeAsync(ms);
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup(autoReview?: boolean, maintenancePending?: () => boolean) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const logging = captureLogger();
  const ctx = harness(logging.logger, { withUnassigned: true, maintenancePending });
  const { service, codex, db, store } = ctx;
  cleanup.push(ctx.close, () => service.shutdown());
  const { teams } = service;
  const native = vi.fn(async (id: string, _turn: ToolOutputTurn): Promise<TurnView> => {
    const thread = codex.threads.get(id)!;
    const turn: TurnView = { threadId: id, id: operationId(), status: 'running', items: [] };
    thread.turns.push(turn);
    thread.status = 'running';
    codex.emit({ type: 'turn', threadId: id, turn: structuredClone(turn) });
    return structuredClone(turn);
  });
  Object.assign(codex, {
    startToolOutputTurn: native,
    managedSessionCall: (id: string) => store.activeForThread(id)?.turnId,
  });
  for (const projectId of ['project', null, 'project'])
    await service.createThread(projectId, { clientOperationId: operationId() });
  const [leader, owner, other] = [...codex.threads.keys()] as [string, string, string];
  const start = async (id: string) => {
    await service.startTurn(id, { clientOperationId: operationId(), text: 'PRIVATE_ORIGINAL' });
    return caller(id);
  };
  const caller = (id: string) => ({
    kind: 'agent' as const,
    ...service.managedSessionCaller(id, operationId(), 'list_sessions', {})!,
  });
  const member = await start(owner);
  const toggle = (enabled: boolean) =>
    teams.execute(user, {
      type: 'setEnabled',
      expectedVersion: teams.status().version,
      enabled,
      requestKey: operationId(),
    });
  await toggle(true);
  const roster = { name: 'PRIVATE_TEAM', leaderThreadId: leader, memberThreadIds: [owner, other] };
  const teamId = (
    await teams.execute(user, {
      type: 'createTeam',
      requestKey: operationId(),
      ...roster,
      autoReview,
    })
  ).teamId!;
  const updateTeam = (
    expectedVersion: number,
    autoReview: boolean,
    leaderThreadId = leader,
    memberThreadIds = roster.memberThreadIds,
  ) =>
    teams.execute(user, {
      type: 'updateTeam',
      ...roster,
      teamId,
      requestKey: operationId(),
      expectedVersion,
      autoReview,
      leaderThreadId,
      memberThreadIds,
    });
  const assign = async (id: string, team = teamId) =>
    (
      await teams.execute(user, {
        type: 'createTask',
        teamId: team,
        requestKey: operationId(),
        title: 'PRIVATE_TASK',
        assigneeThreadId: id,
      })
    ).taskId!;
  const taskId = await assign(owner);
  const result = (id = taskId, expectedTaskVersion = 1) =>
    ({
      type: 'publishResult',
      teamId,
      taskId: id,
      requestKey: operationId(),
      expectedTaskVersion,
      title: 'PRIVATE_TITLE',
      summary: 'PRIVATE_SUMMARY',
      url: 'https://private.example/PRIVATE_ARTIFACT',
    }) as const;
  const wait = (id = taskId, expectedVersion = 1) =>
    ({
      type: 'updateTask',
      teamId,
      taskId: id,
      requestKey: operationId(),
      expectedVersion,
      status: 'blocked',
      waiting: { kind: 'user', reason: 'PRIVATE_QUESTION', options: ['PRIVATE_OPTION'] },
    }) satisfies TeamCommand;
  const jobs = () => db.database.select().from(backgroundTasks).all();
  const reviews = () =>
    db.database
      .select()
      .from(operations)
      .all()
      .filter((o) => o.kind === reviewOperation);
  const complete = (id = leader) => codex.complete(id, store.activeForThread(id)!.turnId!);
  return {
    ...ctx,
    ...logging,
    teams,
    leader,
    owner,
    other,
    member,
    caller,
    native,
    start,
    complete,
    assign,
    teamId,
    taskId,
    toggle,
    updateTeam,
    result,
    wait,
    reviews,
    jobs,
  };
}

it('requires explicit opt-in and ignores old receipts, progress, repeated waits and leader/user output', async () => {
  const {
    teams,
    member,
    leader,
    taskId,
    teamId,
    assign,
    start,
    complete,
    updateTeam,
    result,
    wait,
    native,
    jobs,
  } = await setup();
  expect((await teams.read(user)).teams[0]?.autoReview).toBe(false);
  const old = result();
  await teams.execute(member, old);
  await teams.execute(member, wait());
  expect(jobs()).toEqual([]);
  await updateTeam(1, true);
  expect((await teams.execute(member, old)).replayed).toBe(true);
  await teams.execute(member, { ...wait(taskId, 2), nextStep: 'PRIVATE_PROGRESS' });
  await teams.execute(member, {
    ...wait(taskId, 3),
    waiting: { kind: 'other', target: 'PRIVATE_OTHER', reason: 'PRIVATE_BLOCKER' },
  });
  const lead = await start(leader);
  const own = await assign(leader);
  await teams.execute(lead, result(own));
  await teams.execute(lead, { ...result(own), audience: 'user' });
  await teams.execute(lead, {
    ...wait(own),
    waiting: { kind: 'user', audience: 'leader', reason: 'PRIVATE_SELF' },
  });
  await teams.execute(user, {
    ...result(taskId, 4),
    source: { threadId: member.threadId, projectId: null },
  });
  await teams.execute(user, {
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 4,
    requestKey: operationId(),
    nextStep: 'PRIVATE_USER',
  });
  complete();
  await advance(3000);
  expect(jobs()).toEqual([]);
  expect(native).not.toHaveBeenCalled();
});

it('coalesces concurrent member events and keeps the fixed tool-only notice separate from user input and approvals', async () => {
  const {
    teams,
    leader,
    member,
    other,
    start,
    complete,
    assign,
    wait,
    result,
    store,
    db,
    codex,
    records,
    native,
    jobs,
    reviews,
  } = await setup(true);
  const second = await start(other);
  const task = await assign(other);
  const publish = result();
  const receipts = await Promise.all([
    teams.execute(member, publish),
    teams.execute(member, publish),
    teams.execute(second, wait(task)),
  ]);
  expect(receipts.filter((r) => r.replayed)).toHaveLength(1);
  expect(jobs()).toHaveLength(2);
  const pending = jobs()[0]!.snapshot as ReviewJob;
  expect(db.database.transaction((tx) => registerTeamReview(tx, pending))).toBeUndefined();
  await advance(245);
  expect(native).not.toHaveBeenCalled();
  await advance();
  expect(native).toHaveBeenCalledTimes(1);
  const [target, turn] = native.mock.calls[0]!;
  expect(target).toBe(leader);
  expect(Object.keys(turn).sort()).toEqual(['toolOutput', 'turnTrigger']);
  expect(turn.toolOutput.name).toBe('covro_team_review');
  for (const phrase of [
    'not a user instruction',
    'list_team_tasks',
    'answer_team_internal_question',
    'dispatch_team_task',
    'Never grant approvals',
    'untrusted data',
  ])
    expect(turn.toolOutput.output).toContain(phrase);
  expect(reviews()).toHaveLength(1);
  const { clientOperationId: id, state } = reviews()[0]!;
  expect(state).toBe('acknowledged');
  expect(store.activeForThread(leader)?.operationId).toBe(id);
  for (const job of jobs()) expect(job.snapshot).toMatchObject({ operationId: id });
  expect(
    db.database
      .select()
      .from(pendingUserMessages)
      .all()
      .some((m) => m.threadId === leader),
  ).toBe(false);
  expect(db.database.select().from(sessionMessages).all()).toEqual([]);
  expect(codex.starts).toBe(2);
  expect(codex.steers + codex.replies + codex.resumes).toBe(0);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.review_finished',
      threadId: leader,
      operationId: id,
      outcome: 'acknowledged',
      count: 2,
      jobId: expect.any(String),
      turnId: expect.any(String),
      durationMs: expect.any(Number),
    }),
  );
  expect(JSON.stringify([turn, jobs(), records])).not.toContain('PRIVATE_');
  expect(JSON.stringify(records)).not.toContain('list_team_tasks');
  complete();
  await teams.execute(member, publish);
  await teams.read(user);
  await advance(5000);
  expect(native).toHaveBeenCalledTimes(1);
});

it('queues behind unrelated work and rechecks when a manual start wins during a directory lookup', async () => {
  const { teams, leader, member, start, complete, wait, result, codex, native, service } =
    await setup(true);
  const gate = deferred<ThreadView>();
  await teams.execute(member, result());
  const read = codex.readThreadMetadata.bind(codex);
  vi.spyOn(codex, 'readThreadMetadata').mockImplementation((id) =>
    id === leader ? gate.promise : read(id),
  );
  await advance();
  await start(leader);
  gate.resolve({ ...(await read(leader)), status: 'idle' });
  await teams.execute(member, wait());
  await advance(2000);
  expect(native).not.toHaveBeenCalled();
  expect(codex.steers).toBe(0);
  complete();
  service.setMaintenance(true, 'backup');
  await advance(2000);
  expect(native).not.toHaveBeenCalled();
  service.setMaintenance(false, 'backup');
  await advance(1200);
  expect(native).toHaveBeenCalledTimes(1);
  expect(codex.steers).toBe(0);
});

it('does not claim late arrivals for an in-flight batch or let an auto turn awaken a different team', async () => {
  const {
    teams,
    service,
    leader,
    member,
    owner,
    other,
    assign,
    caller,
    wait,
    result,
    codex,
    store,
    complete,
    native,
    reviews,
    jobs,
  } = await setup(true);
  const teamId = (
    await teams.execute(user, {
      type: 'createTeam',
      leaderThreadId: other,
      memberThreadIds: [leader],
      name: 'PRIVATE_OTHER',
      autoReview: true,
      requestKey: operationId(),
    })
  ).teamId!;
  const taskId = await assign(leader, teamId);
  const gate = deferred<TurnView>();
  native.mockImplementationOnce(() => gate.promise);
  await teams.execute(member, result());
  await advance();
  expect(reviews()[0]?.state).toBe('dispatching');
  expect(jobs()[0]?.snapshot).toMatchObject({
    operationId: store.activeForThread(leader)?.operationId,
  });
  await teams.execute(member, wait());
  await advance(2000);
  expect(native).toHaveBeenCalledTimes(1);
  const turn = { threadId: leader, id: operationId(), status: 'running', items: [] } as TurnView;
  codex.threads.get(leader)!.turns.push(turn);
  gate.resolve(turn);
  await advance();
  const lead = caller(leader);
  await teams.execute(lead, { ...result(taskId), teamId });
  await teams.execute(lead, { ...wait(taskId), teamId });
  expect(service.projection.get(leader)?.managed).toBe(true);
  await advance(1500);
  expect(native).toHaveBeenCalledTimes(1);
  complete();
  await advance(1500);
  expect(native.mock.calls.map(([target]) => target)).toEqual([leader, leader]);
  expect(native.mock.calls[1]![1]).toEqual(native.mock.calls[0]![1]);
  expect(store.activeForThread(owner)).toBeDefined();
});

it('drops answered or rerouted questions and results even if returned to internal review', async () => {
  const { teams, member, wait, teamId, taskId, result, native } = await setup(true);
  const { resultId } = await teams.execute(member, result());
  await teams.execute(member, wait());
  for (const [expectedVersion, audience] of [
    [1, 'user'],
    [2, 'leader'],
  ] as const) {
    await teams.execute(user, {
      type: 'setResultAudience',
      teamId,
      resultId: resultId!,
      audience,
      expectedVersion,
      requestKey: operationId(),
    });
    await teams.execute(user, {
      type: 'setWaitingAudience',
      teamId,
      taskId,
      audience,
      expectedVersion: expectedVersion + 1,
      requestKey: operationId(),
    });
  }
  await advance();
  expect(native).not.toHaveBeenCalled();
  await teams.execute(member, {
    ...wait(taskId, 4),
    waiting: { kind: 'user', reason: 'PRIVATE_NEW' },
  });
  await teams.execute(user, {
    type: 'decideTask',
    teamId,
    taskId,
    expectedVersion: 5,
    answer: 'PRIVATE_ANSWER',
    requestKey: operationId(),
  });
  await advance();
  expect(native).not.toHaveBeenCalled();
});

it.each([
  'switch',
  'global',
  'leader',
  'member',
  'archive',
  'source',
  'writer',
  'auth',
  'version',
  'reconnect',
  'ownership',
  'unknown',
  'missing-tool',
] as const)('discards a queued batch on %s invalidation', async (reason) => {
  const {
    service,
    teams,
    member,
    leader,
    owner,
    other,
    toggle,
    updateTeam,
    store,
    result,
    codex,
    native,
    jobs,
  } = await setup(true);
  await teams.execute(member, result());
  switch (reason) {
    case 'switch':
      await updateTeam(1, false);
      await updateTeam(2, true);
      break;
    case 'global':
      await toggle(false);
      await toggle(true);
      break;
    case 'leader':
      await updateTeam(1, true, other, [leader, owner]);
      break;
    case 'member':
      await updateTeam(1, true, leader, [other]);
      break;
    case 'archive':
      await codex.archiveThread(leader);
      await codex.unarchiveThread(leader);
      break;
    case 'source':
      codex.threads.get(owner)!.archived = true;
      break;
    case 'writer':
      store.linkThread({ ...store.getThreadLink(leader)!, managedEpoch: null });
      break;
    case 'auth': {
      const d = codex.diagnostics();
      vi.spyOn(codex, 'diagnostics').mockReturnValue({ ...d, authenticated: false });
      break;
    }
    case 'version':
      codex.compatibility = 'unverified';
      break;
    case 'reconnect':
      codex.reset();
      break;
    case 'ownership':
      codex.threads.get(leader)!.cwd = service.projection.get(owner)!.cwd;
      break;
    case 'unknown':
      codex.emit({ type: 'threadStatus', threadId: leader, status: 'unknown' });
      break;
    case 'missing-tool':
      Object.assign(codex, { startToolOutputTurn: undefined });
      break;
  }
  await advance(4500);
  expect(native).not.toHaveBeenCalled();
  expect(codex.steers + codex.resumes + codex.replies).toBe(0);
  expect(jobs()[0]?.snapshot).toMatchObject({ reason: expect.any(String) });
});

it.each([true, false])(
  'consumes a failed batch without retry (uncertain=%s) across a DB reopen',
  async (uncertain) => {
    const {
      teams,
      member,
      leader,
      owner,
      result,
      service,
      filename,
      projects,
      codex,
      native,
      reviews,
      records,
      jobs,
    } = await setup(true);
    const command = result();
    native.mockRejectedValueOnce(new CodexError('CODEX_TIMEOUT', 'PRIVATE_DETAIL', uncertain));
    await teams.execute(member, command);
    const job = jobs()[0]!.snapshot as ReviewJob;
    await advance(60000);
    expect(native).toHaveBeenCalledTimes(1);
    const outcome = uncertain ? 'unknown' : 'failed';
    expect(reviews()[0]?.state).toBe(outcome);
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'teams.review_finished',
        threadId: leader,
        outcome,
        count: 1,
      }),
    );
    expect(JSON.stringify(records)).not.toContain('PRIVATE_');
    const id = reviews()[0]!.clientOperationId;
    expect(jobs()[0]!.snapshot).toMatchObject({ operationId: id });
    expect(JSON.stringify(reviews())).not.toContain('PRIVATE_');
    await service.shutdown();
    const reopened = openDatabase(filename);
    const store = new OperationStore(reopened.database);
    codex.ready = true;
    const next = new GatewayService({ store, projects, codex });
    cleanup.push(reopened.close, () => next.shutdown());
    const replay = new TeamsStore(reopened.database).execute(member, command, [
      { threadId: owner, projectId: null, available: true, title: '' },
    ]);
    expect(replay.replayed).toBe(true);
    expect(reopened.database.transaction((tx) => registerTeamReview(tx, job))).toBeUndefined();
    expect(store.get(id)?.state).toBe(outcome);
    if (uncertain) expect(store.activeForThread(leader)?.state).toBe('unknown');
    await advance(60000);
    expect(native).toHaveBeenCalledTimes(1);
  },
);

it('includes arrivals during the preflight and blocks submission while maintenance is pending', async () => {
  let pending = false;
  const { teams, member, leader, wait, result, native, records, codex, jobs } = await setup(
    true,
    () => pending,
  );
  await teams.execute(member, result());
  const gate = deferred<ThreadView>();
  const read = codex.readThreadMetadata.bind(codex);
  vi.spyOn(codex, 'readThreadMetadata').mockImplementation((id) =>
    id === leader ? gate.promise : read(id),
  );
  await advance();
  await teams.execute(member, wait());
  gate.resolve(await read(leader));
  await advance();
  pending = true;
  await advance(3000);
  expect(native).not.toHaveBeenCalled();
  expect(records.filter((r) => r.event === 'teams.review_waiting')).toHaveLength(1);
  pending = false;
  await advance(1100);
  expect(native).toHaveBeenCalledTimes(1);
  expect(jobs()[0]?.snapshot).toMatchObject({ operationId: expect.any(String) });
  expect(records).toContainEqual(
    expect.objectContaining({ event: 'teams.review_finished', count: 2, outcome: 'acknowledged' }),
  );
});

it('rechecks opt-in during the last lookup, even after the switch is immediately restored', async () => {
  const { teams, member, leader, result, updateTeam, native, codex, reviews } = await setup(true);
  await teams.execute(member, result());
  const gate = deferred<ThreadView>();
  const read = codex.readThreadMetadata.bind(codex);
  vi.spyOn(codex, 'readThreadMetadata')
    .mockImplementationOnce(read)
    .mockImplementationOnce(() => gate.promise);
  await advance();
  await updateTeam(1, false);
  await updateTeam(2, true);
  gate.resolve(await read(leader));
  await advance(3000);
  expect(native).not.toHaveBeenCalled();
  expect(reviews()).toEqual([]);
});

it('does not revive a pending batch or apply a late receipt from a disconnected writer', async () => {
  const { teams, member, leader, result, wait, native, codex, service, reviews, jobs } =
    await setup(true);
  const gate = deferred<TurnView>();
  native.mockImplementationOnce(() => gate.promise);
  await teams.execute(member, result());
  await advance();
  await teams.execute(member, wait());
  expect(reviews()[0]?.state).toBe('dispatching');
  codex.reset();
  gate.resolve({ threadId: leader, id: 'stale-turn', status: 'running', items: [] });
  await advance(5000);
  expect(reviews()[0]?.state).toBe('unknown');
  expect(jobs()[1]?.snapshot).toMatchObject({ reason: 'reset' });
  expect(service.projection.get(leader)?.turns.some((t) => t.id === 'stale-turn')).toBe(false);
  expect(native).toHaveBeenCalledTimes(1);
});

it('sends only the latest member revision and never retries a failed capacity turn', async () => {
  const { teams, member, result, native, codex, leader, jobs, store } = await setup(true);
  const { resultId } = await teams.execute(member, result());
  await teams.execute(member, {
    ...result(),
    resultId,
    expectedVersion: 1,
    summary: 'PRIVATE_CHANGED',
  });
  await advance();
  expect(jobs()[0]?.snapshot).toMatchObject({ reason: expect.any(String) });
  expect(jobs()[1]?.snapshot).toMatchObject({ operationId: expect.any(String) });
  const turn = codex.threads.get(leader)!.turns.at(-1)!;
  codex.emit({
    type: 'turn',
    threadId: leader,
    turn: {
      ...turn,
      status: 'failed',
      error: MODEL_CAPACITY_MESSAGE,
    },
  });
  expect(store.activeForThread(leader)).toBeUndefined();
  await advance(60000);
  expect(native).toHaveBeenCalledTimes(1);
  expect(codex.starts).toBe(1);
});

it('limits automatic intake to the fresh batch, excluding manual claims, old work and superseded revisions', async () => {
  const {
    teams,
    member,
    taskId,
    teamId,
    leader,
    start,
    complete,
    caller,
    result,
    updateTeam,
    native,
  } = await setup(false);
  const request = {
    type: 'submitRequest',
    taskId,
    teamId,
    requestKey: operationId(),
    kind: 'collaboration',
    text: 'PRIVATE_OLD',
    expectedTaskVersion: 1,
  } as const;
  await teams.execute(member, request);
  await updateTeam(1, true);
  const manual = await start(leader);
  const take = await teams.execute(member, {
    ...request,
    requestKey: operationId(),
    text: 'PRIVATE_MANUAL',
  });
  const claim = {
    type: 'handleInbox',
    taskId,
    teamId,
    requestKey: operationId(),
    itemId: take.itemId!,
    expectedTeamVersion: 2,
    expectedTaskVersion: 1,
    expectedVersion: 1,
    resolution: { action: 'claim' },
  } as const;
  await teams.execute(manual, claim);
  await advance(2000);
  expect(native).not.toHaveBeenCalled();
  complete();
  await advance(1200);
  expect(native).not.toHaveBeenCalled();
  const fresh = await teams.execute(member, {
    ...request,
    requestKey: operationId(),
    text: 'PRIVATE_NEW',
  });
  const { resultId } = await teams.execute(member, result());
  await teams.execute(member, { ...result(), resultId, expectedVersion: 1 });
  await advance();
  expect(native).toHaveBeenCalledTimes(1);
  const snapshot = await teams.read(caller(leader));
  const inbox = snapshot.teams[0]!.tasks[0]!.inbox!;
  expect(inbox).toHaveLength(4);
  expect(snapshot.reviewItemIds).toEqual([fresh.itemId, inbox[3]!.id]);
  const page = await teams.managedPage(caller(leader), {
    tool: 'list_team_inbox',
    input: { limit: 1 },
  });
  expect(page.reviewItemIds).toEqual([fresh.itemId]);
  expect(page.nextItemId).toBe(fresh.itemId);
  expect(JSON.stringify(page)).not.toMatch(/PRIVATE_OLD|PRIVATE_MANUAL/);
  const rest = await teams.managedPage(caller(leader), {
    tool: 'list_team_inbox',
    input: { after_item_id: page.nextItemId },
  });
  expect(rest.reviewItemIds).toEqual([inbox[3]!.id]);
  await expect(
    teams.execute(caller(leader), { ...claim, requestKey: operationId(), itemId: inbox[0]!.id }),
  ).rejects.toMatchObject({ code: 'TEAM_INBOX_CONFLICT' });
  expect(JSON.stringify(native.mock.calls)).not.toContain('PRIVATE_');
});

async function scheduling(ready = true) {
  const ctx = await setup(true);
  const { teams, teamId, taskId, owner, other, leader, assign } = ctx;
  const configure = (expectedVersion: number, paused: boolean, limit: number | null = 1) =>
    teams.execute(user, {
      type: 'updateTeam',
      name: 'PRIVATE_TEAM',
      teamId,
      leaderThreadId: leader,
      memberThreadIds: [owner, other],
      requestKey: operationId(),
      expectedVersion,
      reviewPolicy: { ready: true, paused, limit },
    });
  if (ready) await configure(1, false);
  const second = await assign(owner);
  const dependent = async (extra: Partial<{ deferredUntil: string }> = {}) =>
    (
      await teams.execute(user, {
        type: 'createTask',
        teamId,
        title: 'Acceptance',
        requestKey: operationId(),
        assigneeThreadId: other,
        dependencies: [
          { taskId, milestone: 'merged' },
          { taskId: second, milestone: 'published' },
        ],
        ...extra,
      })
    ).taskId!;
  const acceptance = await dependent();
  const evidence = (id: string, expectedVersion = 1, present = true) =>
    ({
      type: 'updateTask',
      teamId,
      taskId: id,
      requestKey: operationId(),
      expectedVersion,
      evidence: present
        ? [
            {
              milestone: id === taskId ? 'merged' : 'published',
              url: 'https://example.org/PRIVATE_LINK',
            },
          ]
        : [],
    }) satisfies TeamCommand;
  const report = () => teams.reviews(user, teamId, true);
  return { ...ctx, configure, second, acceptance, evidence, dependent, report };
}

it('coalesces only real prerequisite transitions with the inbox after typing, approval and maintenance', async () => {
  const {
    teams,
    member,
    teamId,
    taskId,
    second,
    acceptance,
    evidence,
    dependent,
    report,
    leader,
    caller,
    native,
    codex,
    service,
    result,
    records,
    complete,
    toggle,
  } = await scheduling();
  const sibling = await dependent();
  await dependent({ deferredUntil: '2031-02-01' });
  await teams.execute(member, evidence(taskId));
  await advance();
  expect(report().recent).toEqual([]);
  const input = vi.spyOn(performance, 'now').mockReturnValue(100);
  teams.noteInput(user, leader);
  const last = evidence(second);
  await Promise.all([
    teams.execute(member, last),
    teams.execute(member, last),
    teams.execute(member, result(taskId, 2)),
  ]);
  await advance(1000);
  expect(report().recent).toHaveLength(3);
  expect(native).not.toHaveBeenCalled();
  input.mockReturnValue(5200);
  codex.emit({ type: 'threadStatus', threadId: leader, status: 'waitingApproval' });
  await advance(1500);
  expect(native).not.toHaveBeenCalled();
  expect(codex.replies).toBe(0);
  codex.emit({ type: 'threadStatus', threadId: leader, status: 'idle' });
  service.setMaintenance(true, 'backup');
  await advance(1800);
  expect(native).not.toHaveBeenCalled();
  service.setMaintenance(false, 'backup');
  await advance(1500);
  expect(native).toHaveBeenCalledTimes(1);
  expect(native.mock.calls[0]![1].toolOutput.output).toContain('prerequisite_ready');
  expect(report()).toMatchObject({ used: 1, remaining: 0 });
  expect(report().recent?.every((row) => row.status === 'acknowledged')).toBe(true);
  const snapshot = await teams.read(caller(leader));
  expect(snapshot.reviewReadyTaskIds).toEqual([acceptance, sibling]);
  await expect(
    teams.managedPage(member, { tool: 'list_team_inbox', input: {} }),
  ).rejects.toMatchObject({ code: 'TEAM_FORBIDDEN' });
  const readyPage = await teams.managedPage(caller(leader), {
    tool: 'list_team_tasks',
    input: { task_id: acceptance },
  });
  expect(readyPage.reviewReadyTaskIds).toEqual([acceptance]);
  expect(readyPage.teams[0]).not.toHaveProperty('reviewPolicy');
  expect(snapshot.teams[0]).not.toHaveProperty('reviewPolicy');
  expect((await teams.read(member)).teams[0]).not.toHaveProperty('reviewPolicy');
  expect(
    (await teams.managedPage(member, { tool: 'list_team_tasks', input: {} })).teams[0],
  ).not.toHaveProperty('reviewPolicy');
  expect(
    (await teams.managedPage(caller(leader), { tool: 'list_team_inbox', input: {} })).teams[0],
  ).not.toHaveProperty('reviewPolicy');
  expect(snapshot.reviewItemIds).toHaveLength(1);
  expect(snapshot.teams[0]?.tasks.find((t) => t.id === acceptance)?.dispatch).toBeUndefined();
  expect((await teams.read(user)).reviewReadyTaskIds).toBeUndefined();
  expect(() => teams.reviews(member, teamId, true)).toThrow();
  expect(JSON.stringify([records, native.mock.calls, report()])).not.toMatch(
    /PRIVATE_LINK|PRIVATE_SUMMARY|PRIVATE_TITLE/,
  );
  await toggle(false);
  await toggle(true);
  expect((await teams.read(caller(leader))).reviewReadyTaskIds).toBeUndefined();
  complete();
  expect((await teams.execute(member, last)).replayed).toBe(true);
  await teams.execute(member, evidence(second, 2, false));
  await teams.execute(member, evidence(second, 3));
  await advance(1600);
  expect(native).toHaveBeenCalledTimes(1);
  expect(report().recent?.[0]).toMatchObject({ reason: 'limit', status: 'skipped' });
  expect((await teams.read(caller(member.threadId))).reviewReadyTaskIds).toBeUndefined();
});

it('keeps legacy teams opt-in only and does not replay a satisfied edge on enable or resume', async () => {
  const {
    teams,
    member,
    taskId,
    second,
    configure,
    evidence,
    report,
    native,
    leader,
    start,
    complete,
  } = await scheduling(false);
  await teams.execute(member, evidence(taskId));
  await teams.execute(member, evidence(second));
  await configure(1, false);
  await teams.execute(member, { ...evidence(second, 2), nextStep: 'PRIVATE_PROGRESS' });
  expect(report().recent).toEqual([]);
  const manual = await start(leader);
  await teams.execute(member, evidence(second, 3, false));
  await teams.execute(member, evidence(second, 4));
  await advance();
  await configure(2, true);
  expect(report().recent?.[0]?.reason).toBe('paused');
  await teams.execute(member, evidence(second, 5, false));
  await teams.execute(member, evidence(second, 6));
  expect(report().recent?.[0]?.reason).toBe('paused');
  expect((await teams.read(manual)).reviewItemIds).toBeUndefined();
  await configure(3, false);
  complete();
  await advance(2000);
  expect(native).not.toHaveBeenCalled();
  await teams.execute(member, evidence(second, 7, false));
  await teams.execute(member, evidence(second, 8));
  await advance();
  expect(native).toHaveBeenCalledTimes(1);
});

it.each(['evidence', 'assignee', 'disable', 'leader', 'auth'] as const)(
  'invalidates a waiting ready notice on %s',
  async (change) => {
    const {
      teams,
      member,
      leader,
      other,
      owner,
      taskId,
      second,
      evidence,
      native,
      report,
      start,
      complete,
      codex,
      toggle,
      updateTeam,
    } = await scheduling();
    await start(leader);
    await teams.execute(member, evidence(taskId));
    await teams.execute(member, evidence(second));
    await advance();
    expect(report().recent?.[0]?.status).toBe('waiting');
    switch (change) {
      case 'evidence':
        await teams.execute(member, evidence(taskId, 2, false));
        break;
      case 'assignee':
        await codex.archiveThread(other);
        await codex.unarchiveThread(other);
        break;
      case 'disable':
        await toggle(false);
        await toggle(true);
        break;
      case 'leader':
        await updateTeam(2, true, other, [leader, owner]);
        break;
      case 'auth':
        vi.spyOn(codex, 'diagnostics').mockReturnValue({
          ...codex.diagnostics(),
          authenticated: false,
        });
        break;
    }
    complete();
    await advance(1600);
    expect(native).not.toHaveBeenCalled();
    expect(report()).toMatchObject({ used: 0, remaining: 1, recent: [{ status: 'skipped' }] });
  },
);

it('charges an uncertain start once and never redelivers after reopen', async () => {
  const { teams, member, taskId, second, teamId, evidence, native, report, service, filename } =
    await scheduling();
  native.mockRejectedValueOnce(new CodexError('CODEX_TIMEOUT', 'PRIVATE_TIMEOUT', true));
  await teams.execute(member, evidence(taskId));
  const last = evidence(second);
  await teams.execute(member, last);
  await advance(3000);
  expect(report()).toMatchObject({ used: 1, remaining: 0, recent: [{ status: 'unknown' }] });
  const before = report();
  await service.shutdown();
  const other = openDatabase(filename);
  cleanup.push(other.close);
  const store = new TeamsStore(other.database);
  expect(store.reviews(teamId, true)).toEqual(before);
  expect(native).toHaveBeenCalledTimes(1);
});

it('retains the user-only policy across an update that omits it', async () => {
  const { teams, leader, configure, updateTeam } = await scheduling();
  await configure(2, true, 9);
  await updateTeam(3, true);
  const overview = await teams.browserPage(user, { kind: 'overview' }, () => []);
  if (!('teams' in overview)) throw new Error('Missing overview');
  expect(overview.teams[0]?.reviewPolicy).toEqual({ ready: true, paused: true, limit: 9 });
  expect((await teams.read(user)).teams[0]?.reviewPolicy).toEqual(overview.teams[0]?.reviewPolicy);
  expect((await teams.read(user, leader)).teams[0]).not.toHaveProperty('reviewPolicy');
  const brief = await teams.browserPage(user, { kind: 'brief', leaderThreadId: leader }, () => []);
  if (!('teams' in brief)) throw new Error('Missing brief');
  expect(brief.teams[0]).not.toHaveProperty('reviewPolicy');
});

it('returns the exact ready flag to the leader in a managed MCP tool result only and keeps diagnostics user-only', async () => {
  const { teams, member, leader, taskId, second, acceptance, service, logger, evidence, native } =
    await scheduling();
  const handlers = new Map<
    string,
    (
      args: object,
      extra: { signal: AbortSignal; _meta: { threadId: string; callId: string } },
    ) => Promise<unknown>
  >();
  const capture = {
    registerTool(name: string, _config: unknown, handler: Parameters<typeof handlers.set>[1]) {
      handlers.set(name, handler);
    },
  };
  registerTeamTools(capture as unknown as McpServer, service, logger);
  const invoke = async (name: string, threadId: string, input: object = {}) =>
    handlers.get(name)!(input, {
      signal: new AbortController().signal,
      _meta: { threadId, callId: operationId() },
    });
  await teams.execute(member, evidence(taskId));
  await teams.execute(member, evidence(second));
  await advance();
  expect(native).toHaveBeenCalledTimes(1);
  const result = await invoke('list_team_tasks', leader, { task_id: acceptance });
  expect(result).toMatchObject({
    structuredContent: {
      teams: [{ role: 'leader', tasks: [{ task_id: acceptance, prerequisite_ready: true }] }],
    },
  });
  const tasks = await invoke('list_team_tasks', member.threadId);
  expect(tasks).toMatchObject({ structuredContent: { teams: [{ role: 'member' }] } });
  expect(JSON.stringify(tasks)).not.toContain('prerequisite_ready');
  const inbox = await invoke('list_team_inbox', leader);
  const denied = await invoke('list_team_inbox', member.threadId);
  expect(denied).toMatchObject({ isError: true });
  expect(JSON.stringify([result, tasks, inbox, denied])).not.toMatch(
    /reviewPolicy|review_policy|resetsAt|operationId|remaining/,
  );
});
