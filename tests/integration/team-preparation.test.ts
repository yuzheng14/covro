import type { CodexClient } from '../../src/codex/types.js';
import { delegationsFor } from '../../src/server/delegations.js';
import { SessionMessageStore } from '../../src/server/db/session-messages.js';
import { expect, it, vi } from 'vitest';
import { operationId } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

const user = { kind: 'user' } as const;
async function setup() {
  const ctx = await setupManaged();
  const { service, call } = ctx;
  const teams = service.teams;
  await teams.execute(user, {
    type: 'setEnabled',
    enabled: true,
    expectedVersion: 0,
    requestKey: 'enable',
  });
  const created = await call('create_team', {
    project_id: 'project',
    name: 'Pins',
    role: 'Lead',
    responsibility: 'Release',
    request_key: 'pins',
  });
  const { team_id } = created.structuredContent as { team_id: string };
  const member = (role: string) => ({
    project_id: 'project',
    team_id,
    role,
    responsibility: 'Own ' + role + ' for pins',
    defer_start: true,
    request_key: operationId(),
  });
  const prepare = async (args: ReturnType<typeof member>) => {
    const response = await call('create_session', args);
    expect(response).toMatchObject({
      structuredContent: {
        team_id,
        stage: 'created',
        status: 'acknowledged',
        readiness: { state: 'ready', revision: expect.any(String) },
      },
    });
    expect(response.structuredContent).not.toHaveProperty('turn_id');
    return (response.structuredContent as { thread_id: string }).thread_id;
  };
  const roster = async () => {
    const data = (await call('list_team_members', { team_id })).structuredContent as {
      members: { thread_id: string; readiness: { revision?: string; state: string } }[];
    };
    return new Map(data.members.map((m) => [m.thread_id, m.readiness]));
  };
  const task = (thread: string, revision?: string) => ({
    team_id,
    title: 'Build pins',
    assignee_thread_id: thread,
    ...(revision && { instruction_revision: revision }),
    deliverable: 'Pin contract',
    request_key: operationId(),
  });
  const dispatch = (task_id: string, revision?: string) => ({
    team_id,
    task_id,
    expected_version: 1,
    ...(revision && { instruction_revision: revision }),
    request_key: operationId(),
  });
  return { ...ctx, teams, team_id, member, prepare, roster, task, dispatch };
}

it('only links submitted sessions to the delegation inbox when the same caller also prepares members', async () => {
  const { call, member, prepare, session, store } = await setup();
  const args = member('Frontend');
  const prepared = await prepare(args);
  expect(store.get(args.request_key)?.result).not.toHaveProperty('delegation');
  const ordinary = { project_id: 'project', prompt: 'Review pins', request_key: operationId() };
  const reply = await call('create_session', ordinary);
  expect(reply.structuredContent).toMatchObject({ stage: 'submitted', status: 'acknowledged' });
  const { thread_id: submitted } = reply.structuredContent as { thread_id: string };
  expect(submitted).not.toBe(prepared);
  expect(await prepare(args)).toBe(prepared);
  expect(delegationsFor(store, session.threadId)).toMatchObject([
    { id: ordinary.request_key, threadId: submitted },
  ]);
});

it('prepares two members silently, checks the actual first inputs and overlaps execution without duplicate turns', async () => {
  const { call, codex, service, prepare, roster, member, task, dispatch, team_id, records } =
    await setup();
  const initial = codex.starts;
  const args = [member('Frontend'), member('Backend')];
  const ids = await Promise.all(args.map(prepare));
  expect(codex.starts).toBe(initial);
  expect(codex.steers).toBe(0);
  const created = codex.creates;
  expect(await Promise.all(args.map(prepare))).toEqual(ids);
  expect(codex.creates).toBe(created);
  expect(
    await call('send_session_message', { target_thread_id: ids[0]!, message: 'start early' }),
  ).toMatchObject({ structuredContent: { error: { code: 'TEAM_DISPATCH_REQUIRED' } } });
  const ready = await roster();
  const sends = await Promise.all(
    ids.map(async (id) => {
      const revision = ready.get(id)!.revision!;
      const register = task(id, revision);
      const saved = await call('create_team_task', register);
      expect(saved).toMatchObject({ structuredContent: { version: 1, replayed: false } });
      const { task_id } = saved.structuredContent as { task_id: string };
      expect(await call('create_team_task', register)).toMatchObject({
        structuredContent: { task_id, replayed: true },
      });
      return dispatch(task_id, revision);
    }),
  );
  expect(codex.starts).toBe(initial);
  // Mirror the adapter's last pre-RPC boundary. Capture the actual tool
  // output separately from the assignment: instructions are never user input.
  const client: CodexClient = codex;
  const start = client.startTurn.bind(client);
  const injected = new Map<string, { at: number; output: unknown }>();
  vi.spyOn(client, 'startTurn').mockImplementation(async (...args) => {
    const id = args[0];
    return service.instructions.hooks.beforePrompt(
      id,
      async (output) => {
        injected.set(id, { at: performance.now(), output: JSON.parse(output) });
      },
      async () => {
        expect(args[9]).toBeTypeOf('function');
        args[9]!();
        return start(...args);
      },
    );
  });
  const events = new Map<string, { start: number; end?: number; text?: string; turn: string }>();
  codex.onStart = (id, turn) => {
    events.set(id, { start: performance.now(), text: turn.items[0]?.text, turn: turn.id });
  };
  const first = await Promise.all(sends.map((s) => call('dispatch_team_task', s)));
  for (const r of first)
    expect(r).toMatchObject({
      structuredContent: { dispatch: { status: 'delivered', accepted: false } },
    });
  expect(events.size).toBe(2);
  for (const [i, id] of ids.entries()) {
    const received = events.get(id)!;
    expect(received.text).toContain('Pin contract');
    expect(received.text).toContain(args[i]!.role);
    expect(received.text).toContain(ids[1 - i]);
    expect(received.text).toContain(team_id);
    expect(received.text).not.toContain(args[i]!.responsibility);
    const snapshot = injected.get(id)!;
    expect(snapshot.at).toBeLessThanOrEqual(received.start);
    expect(snapshot.output).toMatchObject({
      threadId: id,
      revision: ready.get(id)!.revision,
      layers: expect.arrayContaining([
        expect.objectContaining({ scope: 'team', teamId: team_id }),
        expect.objectContaining({
          scope: 'role',
          teamId: team_id,
          role: args[i]!.role,
          content: args[i]!.responsibility,
          version: 3,
        }),
      ]),
    });
    expect(codex.threads.get(id)?.turns).toHaveLength(1);
    expect(codex.threads.get(id)?.status).toBe('running');
    codex.complete(id, received.turn);
    received.end = performance.now();
  }
  expect(Math.max(...[...events.values()].map((e) => e.start))).toBeLessThan(
    Math.min(...[...events.values()].map((e) => e.end!)),
  );
  for (const send of sends)
    expect(await call('dispatch_team_task', send)).toMatchObject({
      structuredContent: { replayed: true },
    });
  expect(codex.starts).toBe(initial + 2);
  expect(codex.steers).toBe(0);
  expect(JSON.stringify(records)).not.toMatch(/Own Frontend|Pin contract/);
});

it('blocks missing and stale versions and missing layers, keeping an independent member dispatchable', async () => {
  const { call, codex, service, prepare, roster, member, task, dispatch } = await setup();
  const id = await prepare(member('Blocked'));
  const independent = await prepare(member('Backend'));
  const ready = await roster();
  const prior = ready.get(id)!.revision!;
  const blocked = {
    isError: true,
    structuredContent: { error: { code: 'TEAM_MEMBER_NOT_READY' } },
  };
  expect(await call('create_team_task', task(id))).toMatchObject(blocked);
  const registered = task(id, prior);
  const saved = await call('create_team_task', registered);
  const { task_id } = saved.structuredContent as { task_id: string };
  const { instructions } = service;
  instructions.save(
    { scope: 'session', threadId: id },
    { expectedVersion: 0, content: 'New instructions', enabled: true },
  );
  expect(await call('create_team_task', registered)).toMatchObject({
    structuredContent: { task_id, replayed: true },
  });
  expect(await call('create_team_task', task(id, prior))).toMatchObject(blocked);
  expect(await call('dispatch_team_task', dispatch(task_id))).toMatchObject(blocked);
  expect(await call('dispatch_team_task', dispatch(task_id, prior))).toMatchObject(blocked);
  instructions.hooks.availability(id, false);
  expect((await roster()).get(id)?.state).toBe('instructions_unavailable');
  expect(
    await call('dispatch_team_task', dispatch(task_id, instructions.effective(id).revision)),
  ).toMatchObject(blocked);
  instructions.hooks.availability(id, true);
  const current = instructions.effective(id);
  const original = instructions.effective.bind(instructions);
  const omit = vi
    .spyOn(instructions, 'effective')
    .mockImplementation((thread) =>
      thread === id
        ? { ...current, layers: current.layers.filter((l) => l.scope !== 'role') }
        : original(thread),
    );
  expect((await roster()).get(id)?.state).toBe('instructions_unavailable');
  expect(await call('dispatch_team_task', dispatch(task_id, current.revision))).toMatchObject(
    blocked,
  );
  const revision = ready.get(independent)!.revision!;
  const next = await call('create_team_task', task(independent, revision));
  const nextId = (next.structuredContent as { task_id: string }).task_id;
  expect(await call('dispatch_team_task', dispatch(nextId, revision))).toMatchObject({
    structuredContent: { dispatch: { status: 'delivered' } },
  });
  expect(codex.threads.get(id)?.turns).toHaveLength(0);
  omit.mockRestore();
  expect(await call('dispatch_team_task', dispatch(task_id, current.revision))).toMatchObject({
    structuredContent: { dispatch: { status: 'delivered' } },
  });
});

it('fences role changes while a send waits for a writer, then permits a confirmed failed dispatch retry', async () => {
  const { call, codex, service, prepare, roster, member, task, dispatch, records } = await setup();
  const id = await prepare(member('Frontend'));
  const revision = (await roster()).get(id)!.revision!;
  const saved = await call('create_team_task', task(id, revision));
  const taskId = (saved.structuredContent as { task_id: string }).task_id;
  const send = dispatch(taskId, revision);
  const insert = SessionMessageStore.prototype.record;
  vi.spyOn(SessionMessageStore.prototype, 'record').mockImplementationOnce(function (
    this: SessionMessageStore,
    row,
  ) {
    insert.call(this, row);
    service.instructions.save(
      { scope: 'session', threadId: id },
      { expectedVersion: 0, content: 'Updated rules', enabled: true },
    );
  });
  const first = await call('dispatch_team_task', send);
  expect(first).toMatchObject({ structuredContent: { dispatch: { status: 'failed' } } });
  expect(await call('dispatch_team_task', send)).toMatchObject({
    structuredContent: { replayed: true, dispatch: { status: 'failed' } },
  });
  expect(codex.threads.get(id)?.turns).toHaveLength(0);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.member_blocked',
      threadId: id,
      reason: 'revision_changed',
    }),
  );
  const fresh = (await roster()).get(id)!.revision!;
  const next = {
    ...dispatch(taskId, fresh),
    expected_version: (first.structuredContent as { version: number }).version,
  };
  expect(await call('dispatch_team_task', next)).toMatchObject({
    structuredContent: { dispatch: { status: 'delivered' } },
  });
  expect(codex.threads.get(id)?.turns).toHaveLength(1);
});

it('does not submit on a failed join or recreate the thread after a lost receipt', async () => {
  const { call, codex, team_id, member, client, other } = await setup();
  const args = member('Backend');
  const starts = codex.starts;
  const creates = codex.creates;
  expect(await client.callTool({ name: 'create_session', arguments: args })).toMatchObject({
    isError: true,
  });
  expect(await call('create_session', args, other)).toMatchObject({ isError: true });
  for (const invalid of [
    { ...args, project_id: null },
    { ...args, team_id: 'other' },
    { ...args, prompt: 'early' },
    { ...args, role: '' },
    { ...args, defer_start: false },
  ]) {
    expect(await call('create_session', invalid)).toMatchObject({ isError: true });
  }
  expect(codex.creates).toBe(creates);
  const read = codex.readThreadMetadata.bind(codex);
  const spy = vi.spyOn(codex, 'readThreadMetadata').mockImplementation(async (id) => {
    if (id === 'thread-' + (creates + 1)) throw new Error('private lookup');
    return read(id);
  });
  const failed = await call('create_session', args);
  expect(failed).toMatchObject({
    isError: true,
    structuredContent: { stage: 'created', status: 'failed', thread_id: expect.any(String) },
  });
  spy.mockRestore();
  expect(await call('create_session', args)).toEqual(failed);
  const { thread_id } = failed.structuredContent as { thread_id: string };
  expect(
    await call('add_team_member', {
      team_id,
      thread_id,
      role: args.role,
      responsibility: args.responsibility,
      request_key: 'recover',
    }),
  ).toMatchObject({ structuredContent: { version: 2 } });
  expect(await call('create_session', { ...args, role: 'Different' })).toMatchObject({
    structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
  });
  expect(codex.creates).toBe(creates + 1);
  expect(codex.starts).toBe(starts);
  const plain = await call('create_session', {
    project_id: 'project',
    prompt: 'ordinary work',
    request_key: operationId(),
  });
  expect(plain).toMatchObject({
    structuredContent: { stage: 'submitted', turn_id: expect.any(String) },
  });
  expect(codex.starts).toBe(starts + 1);
});

it('reconciles the first native turn by ID after response loss without resending', async () => {
  const { call, codex, prepare, member, roster, task, dispatch } = await setup();
  const id = await prepare(member('Frontend'));
  const revision = (await roster()).get(id)!.revision!;
  const saved = await call('create_team_task', task(id, revision));
  const send = dispatch((saved.structuredContent as { task_id: string }).task_id, revision);
  const submit = codex.startTurn.bind(codex);
  // Lose both the native notification and the immediate reconciliation read.
  vi.spyOn(codex, 'emit').mockImplementationOnce(() => {});
  vi.spyOn(codex, 'readThread').mockRejectedValueOnce(new Error('history not yet available'));
  vi.spyOn(codex, 'startTurn').mockImplementationOnce(async (...args) => {
    await submit(...args);
    throw new Error('lost response');
  });
  expect(await call('dispatch_team_task', send)).toMatchObject({
    structuredContent: { dispatch: { status: 'unknown' } },
  });
  expect(await call('dispatch_team_task', send)).toMatchObject({
    structuredContent: { replayed: true, dispatch: { status: 'delivered' } },
  });
  expect(codex.threads.get(id)?.turns).toHaveLength(1);
  expect(codex.steers).toBe(0);
});

it('finds seven deferred members without activating them and moves only the started member to history', async () => {
  const { call, codex, service, prepare, roster, member, task, dispatch, team_id } = await setup();
  const ids = await Promise.all(
    Array.from({ length: 7 }, (_, i) =>
      prepare({ ...member('Design ' + i), ...(i === 0 && { resident: true }) }),
    ),
  );
  const start = codex.starts;
  const ready = await roster();
  const jobs = await Promise.all(
    ids.slice(0, 3).map(
      async (id) =>
        (await call('create_team_task', task(id, ready.get(id)!.revision))).structuredContent as {
          task_id: string;
        },
    ),
  );
  await service.createThread('project', { clientOperationId: operationId() });
  const read = () => service.teams.standby(user);
  const pending = await read();
  expect(pending).toHaveLength(7);
  expect(pending.filter((r) => r.startup === 'assigned')).toHaveLength(3);
  expect(pending.filter((r) => r.startup === 'standby')).toHaveLength(4);
  await codex.renameThread(ids[0]!, 'Twin');
  await codex.renameThread(ids[1]!, 'Twin');
  expect((await read()).filter((m) => m.title === 'Twin')).toHaveLength(2);
  const list = async () =>
    (await call('list_team_members', { team_id })).structuredContent as {
      version: number;
      members: { thread_id: string; startup?: string }[];
    };
  expect((await list()).members.filter((m) => m.startup === 'assigned')).toHaveLength(3);
  expect((await list()).members.find((m) => m.thread_id === ids[0])).toMatchObject({
    resident: true,
    startup: 'assigned',
  });
  expect(codex.starts).toBe(start);
  expect(codex.steers).toBe(0);
  await call('dispatch_team_task', dispatch(jobs[0]!.task_id, ready.get(ids[0]!)!.revision));
  expect(codex.starts).toBe(start + 1);
  expect(await read()).toHaveLength(6);
  expect((await list()).members.find((m) => m.thread_id === ids[0])?.startup).toBeUndefined();
  const history = JSON.stringify(
    (await call('list_sessions', { project_id: 'project' })).structuredContent,
  );
  expect(history).toContain(ids[0]);
  expect(history).not.toContain(ids[1]);
  const current = await list();
  await call('remove_team_member', {
    team_id,
    thread_id: ids[1]!,
    expected_version: current.version,
    request_key: operationId(),
  });
  expect(await read()).toHaveLength(5);
  const status = service.teams.status();
  await service.teams.execute(user, {
    type: 'setEnabled',
    enabled: false,
    expectedVersion: status.version,
    requestKey: operationId(),
  });
  await expect(read()).rejects.toMatchObject({ code: 'TEAMS_DISABLED' });
});
