import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayService } from '../../src/server/service.js';
import { ProjectRegistry } from '../../src/server/projects.js';
import { createApp } from '../../src/server/http.js';
import { parseConfig } from '../../src/server/config.js';
import { toThreadSummary } from '../../src/shared/thread-summary.js';
import { asyncQuestionId } from '../../src/shared/async-questions.js';
import type {
  PendingAction,
  ServerMessage,
  ThreadMutationResult,
  ThreadPage,
} from '../../src/shared/types.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';
import { deferred, DomainCodex, operationId, threadView } from './domain-helpers.js';

vi.mock('node:child_process', { spy: true });

const resources: ReturnType<typeof databaseHarness>[] = [];
function setup(logger?: ReturnType<typeof captureLogger>['logger']) {
  const database = databaseHarness();
  resources.push(database);
  const first = join(database.directory, 'first');
  const second = join(database.directory, 'second');
  const outside = join(database.directory, 'outside');
  for (const directory of [first, second, outside, join(database.directory, 'web')])
    mkdirSync(directory);
  const registered = [
    { id: 'first', name: 'First', path: first },
    { id: 'second', name: 'Second', path: second },
    { id: 'missing', name: 'Unavailable', path: join(database.directory, 'missing') },
  ];
  const projects = new ProjectRegistry(registered);
  const codex = new DomainCodex();
  const service = new GatewayService({ logger, store: database.store, projects, codex });
  const config = parseConfig(
    { projects: registered, dataDir: join(database.directory, 'data') },
    join(database.directory, 'config.json'),
  );
  const app = createApp({ config, service, logger, staticDir: join(database.directory, 'web') });
  return { ...database, first, second, outside, projects, codex, service, app };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const resource of resources.splice(0)) resource.close();
});
async function create(service: GatewayService, projectId: string) {
  const operation = await service.createThread(projectId, { clientOperationId: operationId() });
  return (operation.result as { threadId: string }).threadId;
}
function approval(threadId: string, turnId: string): PendingAction {
  return {
    actionId: `approval-${threadId}`,
    codexEpoch: 'epoch-one',
    rpcId: 1,
    threadId,
    turnId,
    kind: 'command',
    status: 'pending',
    title: 'Sensitive approval title',
    command: 'cat private-key',
    options: [{ id: 'accept', label: 'Allow' }],
    details: { secret: 'sensitive control payload' },
  };
}

describe('project conversation overview', () => {
  it('validates listed sessions without resolving their Git checkout roots', async () => {
    const { service, codex, first } = setup();
    for (let i = 0; i < 30; i++) {
      const thread = threadView(`history-${i}`, first);
      codex.threads.set(thread.id, thread);
    }
    const calls = vi.mocked(execFileSync).mock.calls;
    const boundary = calls.length;

    expect((await service.listThreadSummaries('first')).data).toHaveLength(30);
    expect((await service.listThreadSummaries('first')).data).toHaveLength(30);
    expect(calls.slice(boundary).filter(([command]) => command === 'git')).toHaveLength(0);
  });

  it('identifies completions by turn ID across renames and repeated update timestamps', async () => {
    const { service, codex, first } = setup();
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    const id = await create(service, 'first');
    codex.threads.get(id)!.updatedAt = 123;
    service.projection.get(id)!.updatedAt = 123;
    const noTurns = toThreadSummary(service.projection.get(id)!);
    expect(noTurns).not.toHaveProperty('lastTurnId');
    expect(noTurns).not.toHaveProperty('lastTurnStatus');

    await service.startTurn(id, { clientOperationId: operationId(), text: 'first completion' });
    codex.complete(id, 'turn-1');
    expect(overview.at(-1)).toMatchObject({
      payload: { lastTurnId: 'turn-1', lastTurnStatus: 'completed', updatedAt: 123 },
    });
    await service.renameThread(id, { clientOperationId: operationId(), name: 'Renamed' });
    expect(overview.at(-1)).toMatchObject({
      payload: { title: 'Renamed', lastTurnId: 'turn-1', lastTurnStatus: 'completed' },
    });
    expect((await service.listThreadSummaries('first')).data[0]).toMatchObject({
      lastTurnId: 'turn-1',
      lastTurnStatus: 'completed',
      updatedAt: 123,
    });

    await service.startTurn(id, { clientOperationId: operationId(), text: 'second completion' });
    codex.complete(id, 'turn-2');
    expect(overview.at(-1)).toMatchObject({
      payload: { lastTurnId: 'turn-2', lastTurnStatus: 'completed', updatedAt: 123 },
    });

    // Metadata-only history cannot establish a completed turn from the thread timestamp.
    codex.threads.set('unloaded-history', {
      ...threadView('unloaded-history', first),
      updatedAt: 456,
    });
    const unloaded = (await service.listThreadSummaries('first')).data.find(
      (entry) => entry.id === 'unloaded-history',
    );
    expect(unloaded).toMatchObject({ updatedAt: 456 });
    expect(unloaded).not.toHaveProperty('lastTurnId');
    expect(unloaded).not.toHaveProperty('lastTurnStatus');
  });

  it('persists each read, publishes it once and ignores receipts from earlier turns', async () => {
    const logs = captureLogger();
    const { service, codex, projects, store, app } = setup(logs.logger);
    const id = await create(service, 'first');
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    const read = async (turnId: string) => {
      const response = await app.request(
        `http://127.0.0.1:8787/api/threads/${id}/completion-read`,
        {
          method: 'POST',
          headers: { Origin: 'http://127.0.0.1:8787', 'Content-Type': 'application/json' },
          body: JSON.stringify({ turnId }),
        },
      );
      expect(response.status).toBe(200);
      return response.json();
    };

    await service.startTurn(id, { clientOperationId: operationId(), text: 'first completion' });
    codex.complete(id, 'turn-1');
    const before = await service.listThreadSummaries('first');
    expect(before.data[0]).toMatchObject({ lastTurnId: 'turn-1', lastTurnRead: false });
    const [first, duplicate] = await Promise.all([read('turn-1'), read('turn-1')]);
    expect(first).toEqual(duplicate);
    expect(first).toMatchObject({ summary: { lastTurnId: 'turn-1', lastTurnRead: true } });
    expect(first.cursor.seq).toBeGreaterThan(before.cursor.seq);
    expect(
      overview.filter(
        (event) =>
          event.type === 'event' &&
          event.kind === 'threadSummary' &&
          (event.payload as { lastTurnRead?: boolean }).lastTurnRead,
      ),
    ).toHaveLength(1);
    expect(logs.records.filter((entry) => entry.event === 'completion.read')).toMatchObject([
      { threadId: id, turnId: 'turn-1' },
    ]);

    await service.startTurn(id, { clientOperationId: operationId(), text: 'second completion' });
    codex.complete(id, 'turn-2');
    expect(await read('turn-1')).toMatchObject({
      summary: { lastTurnId: 'turn-2', lastTurnRead: false },
    });
    await read('turn-2');
    const restarted = new GatewayService({ store, projects, codex });
    await restarted.getThread(id);
    expect((await restarted.listThreadSummaries('first')).data[0]).toMatchObject({
      lastTurnId: 'turn-2',
      lastTurnRead: true,
    });
  });

  it('protects a new manual mark from old and tokenless receipts across restarts', async () => {
    const logs = captureLogger();
    const { service, codex, projects, store, app } = setup(logs.logger);
    const id = await create(service, 'first');
    const turnId = 'turn-1';
    await service.startTurn(id, { clientOperationId: operationId(), text: 'Private content' });
    codex.complete(id, turnId);
    const post = (route: string, data: object) =>
      app.request(`http://127.0.0.1:8787/api/threads/${id}/${route}`, {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:8787', 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
    const change = async (data?: object) => {
      const response = await post(data ? 'completion-read' : 'unread', data ?? {});
      expect(response.status).toBe(200);
      return (await response.json()) as ThreadMutationResult;
    };
    expect((await post('completion-read', { turnId: null })).status).toBe(400);
    expect((await post('unread', { turnId })).status).toBe(400);
    const read = await change({ turnId });
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    const first = await change();
    const second = await change();
    const unreadMarkId = second.summary.unreadMarkId!;
    expect(unreadMarkId).toBeTruthy();
    expect(unreadMarkId).not.toBe(first.summary.unreadMarkId);
    expect(second.summary).toEqual({ ...read.summary, lastTurnRead: false, unreadMarkId });
    expect(second.cursor.seq).toBeGreaterThan(first.cursor.seq);
    expect(await change({ turnId })).toEqual(second);
    expect(await change({ turnId, unreadMarkId: first.summary.unreadMarkId })).toEqual(second);
    expect(overview.map((event) => event.type === 'event' && event.kind)).toEqual([
      'threadSummary',
      'threadSummary',
    ]);
    expect(overview.at(-1)).toMatchObject({ payload: second.summary, cursor: second.cursor });
    const restarted = new GatewayService({ store, projects, codex });
    expect((await restarted.listThreadSummaries('first')).data[0]).toMatchObject({ unreadMarkId });
    const [accepted, duplicate] = await Promise.all([
      change({ turnId, unreadMarkId }),
      change({ turnId, unreadMarkId }),
    ]);
    expect(duplicate).toEqual(accepted);
    expect(accepted.summary).toEqual(read.summary);
    expect(overview).toHaveLength(3);
    expect(codex.starts).toBe(1);
    expect(logs.records.filter((entry) => entry.event === 'thread.marked_unread')).toMatchObject([
      { threadId: id, turnId },
      { threadId: id, turnId },
    ]);
    expect(JSON.stringify(logs.records)).not.toContain('Private content');
    expect(JSON.stringify(logs.records)).not.toContain(unreadMarkId);
  });

  it('does not acknowledge a newer completion when dismissing a mark from metadata alone', async () => {
    const { service, codex } = setup();
    const id = await create(service, 'first');
    await service.startTurn(id, { clientOperationId: operationId(), text: 'First' });
    codex.complete(id, 'turn-1');
    const { summary: mark } = await service.changeThreadReadState(id, 'unread');
    await service.startTurn(id, { clientOperationId: operationId(), text: 'Second' });
    codex.complete(id, 'turn-2');
    const { unreadMarkId } = mark;
    const stale = await service.changeThreadReadState(id, { turnId: 'turn-1', unreadMarkId });
    expect(stale.summary).toMatchObject({
      unreadMarkId,
      lastTurnId: 'turn-2',
      lastTurnRead: false,
    });
    const cleared = await service.changeThreadReadState(id, { turnId: null, unreadMarkId });
    expect(cleared.summary).not.toHaveProperty('unreadMarkId');
    expect(cleared.summary).toMatchObject({ lastTurnId: 'turn-2', lastTurnRead: false });
  });

  it('rolls back a failed receipt without losing the reminder or publishing a change', async () => {
    const logs = captureLogger();
    const { service, codex, db } = setup(logs.logger);
    const id = await create(service, 'first');
    await service.startTurn(id, { clientOperationId: operationId(), text: 'First' });
    codex.complete(id, 'turn-1');
    const mark = await service.changeThreadReadState(id, 'unread');
    db.database.$client.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON turn_completion_reads
      BEGIN SELECT RAISE(ABORT, 'private failure'); END;`);
    await expect(
      service.changeThreadReadState(id, {
        turnId: 'turn-1',
        unreadMarkId: mark.summary.unreadMarkId,
      }),
    ).rejects.toMatchObject({ code: 'READ_STATE_WRITE_FAILED' });
    expect(service.events.cursor()).toEqual(mark.cursor);
    expect((await service.listThreadSummaries('first')).data[0]).toEqual(mark.summary);
    expect(logs.records).toContainEqual(
      expect.objectContaining({ event: 'thread.read_state_failed', threadId: id }),
    );
    expect(logs.records.some((entry) => entry.event === 'completion.read')).toBe(false);
    expect(JSON.stringify(logs.records)).not.toContain('private failure');
  });

  it('retains the creator through metadata refreshes, projection updates and summary broadcasts', async () => {
    const { service, codex, first, app } = setup();
    const originator = 'codex_web_ui';
    const thread = { ...threadView('web-created', first), source: 'vscode', originator };
    codex.threads.set(thread.id, thread);
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    codex.emit({ type: 'thread', thread });
    const identity = { id: thread.id, source: 'vscode', originator };
    expect(overview.at(-1)).toMatchObject({ kind: 'threadSummary', payload: identity });
    expect((await service.listThreadSummaries('first')).data).toContainEqual(
      expect.objectContaining(identity),
    );

    await service.getThread(thread.id);
    codex.emit({ type: 'threadName', threadId: thread.id, name: 'Renamed thread' });
    codex.emit({ type: 'threadStatus', threadId: thread.id, status: 'running' });
    expect(service.projection.get(thread.id)).toMatchObject({
      ...identity,
      title: 'Renamed thread',
      status: 'running',
    });
    expect(overview.at(-1)).toMatchObject({ payload: { ...identity, status: 'running' } });
    expect(
      await (await app.request(`http://127.0.0.1:8787/api/threads/${thread.id}`)).json(),
    ).toMatchObject(identity);
  });

  it('reports other projects, new forks and approvals without subscribing to their content', async () => {
    const { service, codex } = setup();
    const first = await create(service, 'first');
    const selected: ServerMessage[] = [];
    const stopSelected = await service.subscribe(first, undefined, (event) => selected.push(event));
    const overview: ServerMessage[] = [];
    const stopOverview = service.subscribeOverview((event) => overview.push(event));
    const second = await create(service, 'second');
    expect(overview.at(-1)).toMatchObject({
      kind: 'threadSummary',
      threadId: second,
      payload: { id: second, projectId: 'second', managed: true, pendingActionCount: 0 },
    });
    await service.startTurn(second, { clientOperationId: operationId(), text: 'secret prompt' });
    codex.emit({ type: 'action', action: approval(second, 'turn-1') });
    expect(
      overview.findLast((event) => event.type === 'event' && event.kind === 'threadSummary'),
    ).toMatchObject({
      kind: 'threadSummary',
      payload: {
        status: 'waitingApproval',
        lastTurnStatus: 'waitingApproval',
        pendingActionCount: 1,
      },
    });
    const atApproval = overview.length;
    for (let i = 0; i < 10; i++)
      codex.emit({
        type: 'delta',
        threadId: second,
        turnId: 'turn-1',
        itemId: 'agent',
        field: 'text',
        delta: 'secret model output',
        itemType: 'agentMessage',
      });
    expect(overview).toHaveLength(atApproval);
    codex.complete(second, 'turn-1');
    expect(overview.at(-1)).toMatchObject({
      payload: { status: 'completed', lastTurnStatus: 'completed', pendingActionCount: 0 },
    });
    codex.emit({ type: 'threadStatus', threadId: second, status: 'idle' });
    expect(overview.at(-1)).toMatchObject({
      payload: { status: 'idle', lastTurnStatus: 'completed' },
    });
    await service.forkThread(second, { clientOperationId: operationId() });
    expect(overview.at(-1)).toMatchObject({
      payload: { id: 'fork-1', forkedFromId: second, projectId: 'second', managed: true },
    });
    const encoded = JSON.stringify(overview);
    for (const forbidden of [
      'secret prompt',
      'secret model output',
      'private-key',
      'details',
      'cwd',
      'turns',
      'actions',
      'execution',
    ])
      expect(encoded).not.toContain(forbidden);
    expect(
      selected.filter((event) => event.type === 'event' && event.kind === 'threadPatch'),
    ).toEqual([]);
    expect(selected.some((event) => event.type === 'event' && event.kind === 'threadSummary')).toBe(
      false,
    );
    stopOverview();
    stopSelected();
    const beforeStop = overview.length;
    codex.emit({ type: 'threadStatus', threadId: second, status: 'running' });
    expect(overview).toHaveLength(beforeStop);
  });

  it('keeps detail replay intact and broadcasts runtime resets as unknown metadata', async () => {
    const { service, codex } = setup();
    const id = await create(service, 'first');
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    const cursor = service.events.cursor();
    await service.startTurn(id, { clientOperationId: operationId(), text: 'continue' });
    const runningSummary = overview.at(-1)!;
    expect(overview.at(-1)).toMatchObject({
      payload: { status: 'running', lastTurnStatus: 'running' },
    });
    codex.reset();
    expect(overview.at(-1)).toMatchObject({
      payload: { status: 'unknown', lastTurnStatus: 'unknown', managed: false },
    });
    const replay: ServerMessage[] = [];
    (await service.subscribe(id, cursor, (event) => replay.push(event)))();
    expect(replay.some((event) => event.type === 'event' && event.kind === 'threadSummary')).toBe(
      false,
    );
    expect(
      replay.filter((event) => event.type === 'event' && event.kind === 'threadPatch').length,
    ).toBeGreaterThan(0);
    expect(replay).toContainEqual(
      expect.objectContaining({
        kind: 'threadPatch',
        cursor: 'cursor' in runningSummary ? runningSummary.cursor : undefined,
        payload: expect.objectContaining({
          thread: expect.objectContaining({ status: 'running' }),
        }),
      }),
    );
    expect(replay).toContainEqual(expect.objectContaining({ kind: 'runtime' }));
  });

  it('filters foreign projects and stops overview disclosure when a registered directory disappears', async () => {
    const { service, codex, first, second, outside } = setup();
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    codex.emit({ type: 'thread', thread: threadView('foreign', outside) });
    codex.emit({ type: 'action', action: approval('foreign', 'foreign-turn') });
    expect(overview).toEqual([]);
    const id = await create(service, 'first');
    const count = overview.length;
    rmSync(first, { recursive: true });
    codex.emit({ type: 'threadStatus', threadId: id, status: 'running' });
    expect(overview).toHaveLength(count);
    codex.threads.set('other', threadView('other', second));
    await expect(service.listThreadSummaries('first')).rejects.toMatchObject({
      code: 'PROJECT_UNAVAILABLE',
    });
    expect((await service.listThreadSummaries('second')).data).toEqual([
      expect.objectContaining({ id: 'other', projectId: 'second' }),
    ]);
  });

  it('paginates summaries independently, checks ownership and exposes a start-of-read cursor', async () => {
    const { service, codex, first, second } = setup();
    const firstThread = threadView('first-thread', first);
    firstThread.forkedFromId = 'parent';
    firstThread.updatedAt = 123;
    firstThread.turns = [
      {
        id: 'turn',
        threadId: firstThread.id,
        status: 'completed',
        items: [{ id: 'item', type: 'userMessage', text: 'secret history' }],
      },
    ];
    const secondThread = threadView('second-thread', first);
    const foreign = threadView('foreign', second);
    const gate = deferred<ThreadPage>();
    const list = vi
      .spyOn(codex, 'listThreads')
      .mockReturnValueOnce(gate.promise)
      .mockResolvedValueOnce({ data: [secondThread], nextCursor: null });
    const start = service.events.cursor();
    const pending = service.listThreadSummaries('first');
    codex.emit({ type: 'thread', thread: foreign });
    gate.resolve({ data: [firstThread, foreign], nextCursor: 'next-page' });
    const page = await pending;
    expect(page).toEqual({
      cursor: start,
      nextCursor: 'next-page',
      data: [
        {
          id: 'first-thread',
          archived: false,
          forkedFromId: 'parent',
          projectId: 'first',
          source: 'appServer',
          originator: null,
          title: 'first-thread',
          status: 'idle',
          managed: false,
          updatedAt: 123,
          hasActiveLoops: false,
          pendingActionCount: 0,
          pendingQuestionCount: 0,
          lastTurnId: 'turn',
          lastTurnStatus: 'completed',
          lastTurnRead: false,
          historyVisible: true,
        },
      ],
    });
    expect(page.cursor.seq).toBeLessThan(service.events.cursor().seq);
    expect(await service.listThreadSummaries('first', page.nextCursor!)).toMatchObject({
      data: [{ id: 'second-thread' }],
      nextCursor: null,
    });
    expect(list.mock.calls.map((call) => call[1])).toEqual([undefined, 'next-page']);
    expect(codex.resumes).toBe(0);
    expect(codex.starts).toBe(0);
  });

  it('broadcasts unanswered async groups independently of execution and approval status', async () => {
    const { service, codex } = setup();
    const overview: ServerMessage[] = [];
    service.subscribeOverview((event) => overview.push(event));
    const id = await create(service, 'first');
    await service.startTurn(id, { clientOperationId: operationId(), text: 'Ask preferences' });
    codex.emit({
      type: 'item',
      threadId: id,
      turnId: 'turn-1',
      item: {
        id: 'question',
        type: 'agentMessage',
        delivery: 'async',
        questions: [
          { title: 'Private theme question', options: ['dark'] },
          { title: 'Private project question', options: null },
        ],
      },
    });
    const latest = () =>
      overview.filter((event) => event.type === 'event' && event.kind === 'threadSummary').at(-1);
    expect(latest()).toMatchObject({
      payload: { status: 'running', pendingQuestionCount: 1, pendingActionCount: 0 },
    });
    codex.emit({ type: 'action', action: approval(id, 'turn-1') });
    expect(latest()).toMatchObject({
      payload: { status: 'waitingApproval', pendingQuestionCount: 1, pendingActionCount: 1 },
    });
    const marked = await service.changeThreadReadState(id, 'unread');
    expect(marked.summary).toMatchObject({
      status: 'waitingApproval',
      pendingQuestionCount: 1,
      pendingActionCount: 1,
      unreadMarkId: expect.any(String),
    });
    const cleared = await service.changeThreadReadState(id, {
      turnId: null,
      unreadMarkId: marked.summary.unreadMarkId,
    });
    expect(cleared.summary).toMatchObject({
      status: 'waitingApproval',
      pendingQuestionCount: 1,
      pendingActionCount: 1,
    });
    expect(cleared.summary).not.toHaveProperty('unreadMarkId');
    expect(codex.replies).toBe(0);
    codex.complete(id, 'turn-1');
    expect(latest()).toMatchObject({
      payload: { status: 'completed', pendingQuestionCount: 1, pendingActionCount: 0 },
    });
    expect((await service.listThreadSummaries('first')).data[0]).toMatchObject({
      pendingQuestionCount: 1,
    });
    await service.startTurn(id, {
      clientOperationId: operationId(),
      text: 'An ordinary follow-up',
    });
    expect(toThreadSummary(service.projection.get(id)!).pendingQuestionCount).toBe(1);
    for (const [index, question] of [
      'Private theme question',
      'Private project question',
    ].entries()) {
      codex.emit({
        type: 'item',
        threadId: id,
        turnId: 'turn-2',
        item: {
          id: `answer-${index}`,
          type: 'userMessage',
          questionReplies: [
            {
              questionItemId: index === 0 ? asyncQuestionId('question', index) : 'question',
              question,
              answer: 'Private answer',
            },
          ],
        },
      });
      expect(latest()).toMatchObject({
        payload: { status: 'running', pendingQuestionCount: index === 0 ? 1 : 0 },
      });
    }
    expect(
      JSON.stringify(
        overview.filter((event) => event.type === 'event' && event.kind === 'threadSummary'),
      ),
    ).not.toContain('Private');
  });

  it('lists each authorized approval independently of sidebar pages and notification delivery', async () => {
    const { logger, records } = captureLogger();
    const { service, app, codex, outside } = setup(logger);
    const first = await create(service, 'first');
    const second = await create(service, 'second');
    const hidden = await create(service, 'first');
    const a = approval(first, 'turn');
    const b = approval(second, 'turn');
    const mcp: PendingAction = {
      ...a,
      actionId: 'mcp',
      kind: 'elicitation',
      elicitation: {
        serverName: 'upload',
        mode: 'form',
        fields: [],
        approval: { allowSession: false },
      },
    };
    for (const action of [
      a,
      mcp,
      b,
      approval(hidden, 'turn'),
      approval('unowned', 'turn'),
      { ...mcp, actionId: 'form', elicitation: { serverName: 'ask', mode: 'form', fields: [] } },
      { ...a, actionId: 'prompt', kind: 'questions' },
      { ...a, actionId: 'future', kind: 'unsupported' },
      { ...a, actionId: 'stale', status: 'expired' },
      { ...a, actionId: 'claimed', status: 'responding' },
    ] satisfies PendingAction[])
      codex.emit({ type: 'action', action });
    service.projection.get(hidden)!.cwd = outside;
    const endpoint = 'http://127.0.0.1:8787/api/approvals?scope=first';
    const counts = await app.request(endpoint);
    expect(counts.headers.get('cache-control')).toBe('no-store');
    expect(await counts.json()).toEqual({ total: 3, current: 2, entries: [] });
    const current = await app.request(endpoint + '&view=current');
    expect(await current.json()).toMatchObject({
      total: 3,
      current: 2,
      entries: [
        { threadId: first, action: a },
        { threadId: first, action: mcp },
      ],
    });
    expect(await (await app.request(endpoint + '&view=all')).json()).toMatchObject({
      entries: [{ action: a }, { action: mcp }, { threadId: second, action: b }],
    });
    expect((await app.request(endpoint + '&view=invalid')).status).toBe(400);
    expect(
      (await app.request(endpoint + '&view=all', { headers: { Origin: 'https://example.com' } }))
        .status,
    ).toBe(403);
    expect(records).toContainEqual(
      expect.objectContaining({ event: 'http.completed', route: '/api/approvals', status: 200 }),
    );
    expect(JSON.stringify(records)).not.toMatch(
      /sensitive control payload|private-key|Sensitive approval/,
    );
    expect(codex.replies).toBe(0);
    expect(codex.resumes).toBe(0);
    expect(codex.starts).toBe(0);
  });

  it('removes claims immediately, restores definite failures and never reoffers uncertain replies', async () => {
    const { logger, records } = captureLogger();
    const { service, codex } = setup(logger);
    const id = await create(service, 'first');
    const action = approval(id, 'turn');
    codex.emit({ type: 'action', action });
    const counts = () => service.pendingApprovals('first', 'counts').total;
    const resolve = () =>
      service.resolveAction(action.actionId, {
        clientOperationId: operationId(),
        resolution: { decision: 'accept' },
      });
    expect(counts()).toBe(1);
    const gate = deferred<void>();
    codex.replyGate = gate;
    const first = resolve();
    await vi.waitFor(() => expect(codex.replies).toBe(1));
    expect(counts()).toBe(0);
    await expect(resolve()).rejects.toMatchObject({ code: 'ACTION_CONFLICT' });
    gate.reject(Object.assign(new Error('sensitive control payload'), { uncertain: false }));
    await expect(first).rejects.toThrow();
    expect(counts()).toBe(1);
    codex.replyGate = undefined;
    vi.spyOn(codex, 'respond').mockRejectedValueOnce(new Error('sensitive control payload'));
    await expect(resolve()).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
    expect(counts()).toBe(0);
    await expect(resolve()).rejects.toMatchObject({ code: 'ACTION_CONFLICT' });
    expect(records).toContainEqual(
      expect.objectContaining({ event: 'operation.failed', uncertain: true }),
    );
    expect(JSON.stringify(records)).not.toContain('sensitive control payload');
    codex.reset();
    expect(counts()).toBe(0);
    await expect(resolve()).rejects.toMatchObject({ code: 'ACTION_EXPIRED' });
  });

  it('counts unresolved controls without leaking their body and leaves detailed GET unchanged', async () => {
    const { service, app } = setup();
    const id = await create(service, 'first');
    const thread = service.projection.get(id)!;
    thread.actions = [
      approval(id, 'turn'),
      { ...approval(id, 'turn'), actionId: 'responding', status: 'responding' },
      { ...approval(id, 'turn'), actionId: 'expired', status: 'expired' },
      { ...approval(id, 'turn'), actionId: 'responded', status: 'responded' },
    ];
    expect(toThreadSummary(thread).pendingActionCount).toBe(2);
    const response = await app.request('http://127.0.0.1:8787/api/projects/first/threads');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ id, pendingActionCount: 2 }],
      cursor: service.events.cursor(),
    });
    const detail = await app.request(`http://127.0.0.1:8787/api/threads/${id}`);
    expect(await detail.json()).toMatchObject({
      id,
      actions: thread.actions,
      turns: [],
      cwd: thread.cwd,
    });
    const legacy = await app.request('http://127.0.0.1:8787/api/threads?projectId=first');
    expect(await legacy.json()).toMatchObject({ data: [{ id, actions: thread.actions }] });
    for (const [path, status, code] of [
      ['missing', 409, 'PROJECT_UNAVAILABLE'],
      ['unregistered', 404, 'PROJECT_NOT_FOUND'],
      ['first?cursor=', 400, 'VALIDATION_FAILED'],
    ] as const) {
      const [project, query = ''] = path.split('?');
      const result = await app.request(
        `http://127.0.0.1:8787/api/projects/${project}/threads${query ? `?${query}` : ''}`,
      );
      expect(result.status).toBe(status);
      expect(await result.json()).toMatchObject({ error: { code } });
    }
    const forbidden = await app.request('http://attacker.invalid/api/projects/first/threads');
    expect(forbidden.status).toBe(403);
  });
});
