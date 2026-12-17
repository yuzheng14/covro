import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { GatewayService } from '../../src/server/service.js';
import { AppError } from '../../src/shared/errors.js';
import { deferred, operationId } from './domain-helpers.js';
import { setupManaged, type ToolArguments } from './managed-mcp-helpers.js';

it('preloads the Teams catalog only on the managed transport and rejects forged native calls', async () => {
  const { managed, client, service, session, other, observe, records } = await setupManaged();
  const tools = (await managed.listTools()).tools.filter((tool) => tool.name.includes('_team_'));
  expect(tools.map((tool) => tool.annotations?.readOnlyHint)).toEqual([true, false, false, false]);
  for (const tool of tools) {
    expect(tool.inputSchema.additionalProperties).toBe(false);
    if (!tool.annotations?.readOnlyHint) {
      expect(tool.inputSchema.required).toContain('request_key');
      expect(tool.annotations?.openWorldHint).toBeUndefined();
    }
  }
  expect((await client.listTools()).tools.some((tool) => tool.name.includes('_team_'))).toBe(false);
  const read = vi.spyOn(service.teams, 'read');
  const execute = vi.spyOn(service.teams, 'execute');
  const callId = operationId();
  const args = {
    team_id: 'private-team',
    task_id: 'private-task',
    expected_version: 1,
    next_step: 'private-step',
    request_key: operationId(),
  };
  observe(session, callId, 'update_team_task', args);
  const params = {
    name: 'update_team_task',
    arguments: args,
    _meta: { threadId: session.threadId, callId },
  };
  expect(await client.callTool(params)).toMatchObject({ isError: true });
  for (const arguments_ of [
    { ...args, private_field: 'private-body' },
    { ...args, request_key: undefined },
    {
      ...args,
      waiting: { kind: 'user', reason: 'private-reason', source: { thread_id: other.threadId } },
    },
    { ...args, actor: { kind: 'user' } },
    { ...args, thread_id: other.threadId },
  ]) {
    const reply = await managed.callTool({ ...params, arguments: arguments_ });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('private');
  }
  const rejected = await Promise.all([
    managed.callTool({ ...params, arguments: { ...args, next_step: args.next_step + ' ' } }),
    managed.callTool({ ...params, _meta: { threadId: other.threadId, callId } }),
    managed.callTool({ ...params, name: 'list_team_tasks', arguments: {} }),
  ]);
  for (const reply of rejected)
    expect(reply).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
    });
  expect(read).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp.team_rejected',
      kind: 'update_team_task',
      errorCode: 'MCP_SESSION_REQUIRED',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('private');
});

it('rechecks a live Teams caller after an asynchronous read and redacts errors and receipts', async () => {
  const { call, service, registry, session, records } = await setupManaged();
  const entered = deferred<void>();
  const finish = deferred<void>();
  vi.spyOn(service.teams, 'read').mockImplementationOnce(async (actor) => {
    expect(actor).toMatchObject({ kind: 'agent', ...session, assertCurrent: expect.any(Function) });
    entered.resolve();
    await finish.promise;
    return { enabled: true, version: 5, waitingCount: 2, unreadCount: 1, teams: [] };
  });
  const result = call('list_team_tasks');
  await entered.promise;
  registry.finishTurn(session.threadId, session.turnId);
  finish.resolve();
  expect(await result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  const execute = vi
    .spyOn(service.teams, 'execute')
    .mockRejectedValueOnce(
      new AppError('TEAMS_DISABLED', 'private-path', 403, { summary: 'private-result' }),
    )
    .mockRejectedValueOnce(new Error('private-stack'));
  const args = {
    team_id: 'private-team',
    task_id: 'private-task',
    expected_task_version: 1,
    title: 'private-title',
    summary: 'private-body',
    request_key: operationId(),
    url: 'https://example.com/private-url',
    file_path: 'private-path',
  };
  const invalidRevisions: ToolArguments[] = [
    { result_id: 'x' },
    { expected_version: 1 },
    { url: 'https://secret@example.com/' },
  ];
  for (const invalid of invalidRevisions) {
    const reply = await call('publish_team_result', { ...args, ...invalid });
    expect(reply).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'VALIDATION_ERROR' } },
    });
  }
  expect(execute).not.toHaveBeenCalled();
  for (const code of ['TEAMS_DISABLED', 'INTERNAL_ERROR']) {
    const reply = await call('publish_team_result', args);
    expect(reply).toMatchObject({ isError: true, structuredContent: { error: { code } } });
    expect(JSON.stringify(reply)).not.toContain('private');
    expect(JSON.stringify(reply)).not.toContain(args.request_key);
  }
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp.team_rejected',
      ...session,
      errorCode: 'TEAMS_DISABLED',
      outcome: 'rejected',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('private');
  expect(JSON.stringify(records)).not.toContain(args.request_key);
});

const user = { kind: 'user' } as const;
async function toggleTeams(service: GatewayService, enabled: boolean) {
  await service.teams.execute(user, {
    type: 'setEnabled',
    enabled,
    expectedVersion: service.teams.status().version,
    requestKey: operationId(),
  });
}

async function teamFixture(five = false) {
  const ctx = await setupManaged({ withUnassigned: true });
  const { service, session, other, startSession, projects, directory } = ctx;
  expect((await ctx.call('list_team_tasks')).structuredContent).toMatchObject({
    error: { code: 'TEAMS_DISABLED' },
  });
  const members = [other, await startSession(null)];
  if (five) {
    const path = join(directory, 'second-project');
    mkdirSync(path);
    const second = projects.add({ path });
    members.push(
      await startSession(second.id),
      await startSession(second.id),
      await startSession(null),
    );
  }
  await toggleTeams(service, true);
  const { teamId } = await service.teams.execute(user, {
    type: 'createTeam',
    name: 'Release',
    leaderThreadId: session.threadId,
    memberThreadIds: members.map((member) => member.threadId),
    requestKey: operationId(),
  });
  const assign = async (member: typeof other) => {
    const args = {
      team_id: teamId!,
      title: 'private-task',
      assignee_thread_id: member.threadId,
      request_key: operationId(),
    };
    const reply = await ctx.call('create_team_task', args);
    expect(reply.structuredContent).toMatchObject({ version: 1, replayed: false });
    return (reply.structuredContent as { task_id: string }).task_id;
  };
  return { ...ctx, team_id: teamId!, members, assign };
}

it('rechecks Teams membership and ownership before replaying a lost receipt, even with a new call ID', async () => {
  const { service, call, team_id, assign, session, other, members, records } = await teamFixture();
  const task_id = await assign(other);
  const task = { team_id, task_id };
  const delivery = {
    ...task,
    expected_task_version: 1,
    title: 'private-note',
    summary: 'private-summary',
    request_key: operationId(),
  };
  const publish = () => call('publish_team_result', delivery, other);
  await publish(); // Drop the first receipt.
  const replay = await publish();
  expect(replay.structuredContent).toMatchObject({
    ...task,
    request_key: delivery.request_key,
    replayed: true,
    version: 1,
  });
  const { result_id } = replay.structuredContent as { result_id: string };
  expect((await service.teams.read(user)).teams[0]?.results).toHaveLength(1);
  expect(
    (await call('publish_team_result', { ...delivery, summary: 'changed' }, other))
      .structuredContent,
  ).toMatchObject({ error: { code: 'TEAM_REQUEST_CONFLICT' } });
  const revision = {
    ...delivery,
    result_id,
    expected_version: 1,
    summary: 'private-revision',
    request_key: operationId(),
  };
  expect((await call('publish_team_result', revision, other)).structuredContent).toMatchObject({
    result_id,
    version: 2,
    replayed: false,
  });
  const overview = await call('list_team_tasks', { team_id }, session);
  expect(overview.structuredContent).toMatchObject({
    teams: [
      { role: 'leader', tasks: [{ status: 'assigned' }], results: [{ result_id, version: 2 }] },
    ],
  });
  expect(JSON.stringify(overview)).not.toContain('private-revision');
  const detail = await call('list_team_tasks', { result_id }, session);
  expect(detail.structuredContent).toMatchObject({
    teams: [{ results: [{ summary: 'private-revision' }] }],
  });
  expect(JSON.stringify(detail)).not.toContain('private-summary');
  expect(service.teams.status().unreadCount).toBe(1);
  await toggleTeams(service, false);
  const version = service.teams.status().version;
  for (const reply of [
    await call('list_team_tasks', { result_id }, other),
    await publish(),
    await call('publish_team_result', { ...delivery, request_key: operationId() }, other),
  ]) {
    expect(reply).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'TEAMS_DISABLED' } },
    });
    expect(JSON.stringify(reply)).not.toContain(result_id);
  }
  expect(service.teams.status().version).toBe(version);
  expect((await call('list_loops')).structuredContent).toEqual({ loops: [] });
  await toggleTeams(service, true);
  expect(await publish()).toEqual(replay);
  const reassign = {
    ...task,
    expected_version: 1,
    assignee_thread_id: members[1]!.threadId,
    request_key: operationId(),
  };
  expect((await call('update_team_task', reassign, other)).isError).toBe(true);
  expect((await call('update_team_task', reassign, session)).structuredContent).toMatchObject({
    version: 2,
  });
  expect((await publish()).structuredContent).toMatchObject({ error: { code: 'TEAM_FORBIDDEN' } });
  expect(JSON.stringify(await call('list_team_tasks', { result_id }, other))).not.toContain(
    'private-',
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      ...other,
      event: 'mcp.team_completed',
      kind: 'publish_team_result',
      replayed: true,
      outcome: 'acknowledged',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('private-');
  expect(JSON.stringify(records)).not.toContain(delivery.request_key);
});

it('keeps Teams progress from five live members out of the leader conversation', async () => {
  const { service, call, codex, members, session, assign, team_id } = await teamFixture(true);
  const before = await codex.readThread(session.threadId);
  const { starts, steers } = codex;
  const tasks = await Promise.all(members.map(assign));
  const first = members[0]!;
  const mine = await call('list_team_tasks', {}, first);
  expect(mine.structuredContent).toMatchObject({
    teams: [{ role: 'member', tasks: [{ task_id: tasks[0], status: 'assigned' }] }],
  });
  expect(JSON.stringify(mine)).not.toContain(tasks[1]!);
  expect(
    (
      await call(
        'publish_team_result',
        {
          team_id,
          task_id: tasks[0]!,
          expected_task_version: 1,
          title: 'Release notes',
          summary: 'Ready to share',
          request_key: operationId(),
        },
        first,
      )
    ).isError,
  ).toBeFalsy();
  for (let i = 1; i <= 4; i++) {
    await Promise.all(
      members.map(async (member, index) => {
        const reply = await call(
          'update_team_task',
          {
            team_id,
            task_id: tasks[index]!,
            expected_version: i,
            status: 'in_progress',
            next_step: 'step-' + i,
            request_key: operationId(),
          },
          member,
        );
        expect(reply.structuredContent).toMatchObject({ version: i + 1 });
      }),
    );
  }
  const waiting = { kind: 'user', reason: 'Select the cover' };
  const wait = await call(
    'update_team_task',
    {
      team_id,
      task_id: tasks[0]!,
      expected_version: 5,
      status: 'blocked',
      waiting,
      request_key: operationId(),
    },
    first,
  );
  expect(wait.structuredContent).toMatchObject({ version: 6 });
  const board = (await service.teams.read(user)).teams[0]!;
  const blocked = board.tasks.find((task) => task.id === tasks[0])!;
  expect(blocked.waiting?.source).toEqual({
    threadId: first.threadId,
    projectId: 'project',
    turnId: first.turnId,
  });
  expect(service.teams.status()).toMatchObject({ waitingCount: 1, unreadCount: 1 });
  expect((await call('list_team_tasks', { task_id: tasks[0]! })).structuredContent).toMatchObject({
    teams: [{ tasks: [{ status: 'blocked', waiting }] }],
  });
  expect(codex).toMatchObject({ starts, steers });
  expect(await codex.readThread(session.threadId)).toEqual(before);
});

it('never exposes a Teams file outside its own unassigned workspace or after removal', async () => {
  const { call, assign, members, team_id, codex, session } = await teamFixture(true);
  const owner = members[1]!;
  const peer = members[4]!;
  const task_id = await assign(owner);
  const file_path = 'private-report.md';
  const file = join(codex.threads.get(owner.threadId)!.cwd, file_path);
  writeFileSync(file, 'private-file-body');
  const args = {
    team_id,
    task_id,
    expected_task_version: 1,
    title: 'Report',
    summary: 'ok',
    file_path,
    request_key: operationId(),
  };
  const reply = await call('publish_team_result', args, owner);
  const { result_id } = reply.structuredContent as { result_id: string };
  expect(result_id).toBeTruthy();
  const detail = (caller: typeof owner) => call('list_team_tasks', { result_id }, caller);
  expect(JSON.stringify(await detail(owner))).toContain(file_path);
  expect(JSON.stringify(await detail(session))).not.toContain(file_path);
  const denied = await call(
    'publish_team_result',
    { ...args, task_id: await assign(peer), file_path: file, request_key: operationId() },
    peer,
  );
  expect(denied.isError).toBe(true);
  expect(JSON.stringify(denied)).not.toContain(file_path);
  rmSync(file);
  const unavailable = await detail(owner);
  expect(unavailable.structuredContent).toMatchObject({
    teams: [{ results: [{ summary: 'ok', file_unavailable: true }] }],
  });
  expect(JSON.stringify(unavailable)).not.toContain(file_path);
});

it('discards an in-flight Teams write if the experiment is switched off during authorization', async () => {
  const { call, service, codex, team_id, assign, other } = await teamFixture();
  const task_id = await assign(other);
  const entered = deferred<void>(),
    finish = deferred<void>();
  const read = codex.readThreadMetadata.bind(codex);
  vi.spyOn(codex, 'readThreadMetadata').mockImplementationOnce(async (id) => {
    entered.resolve();
    await finish.promise;
    return read(id);
  });
  const pending = call(
    'publish_team_result',
    {
      team_id,
      task_id,
      expected_task_version: 1,
      request_key: operationId(),
      title: 'private-title',
      summary: 'private-summary',
    },
    other,
  );
  await entered.promise;
  await toggleTeams(service, false);
  finish.resolve();
  const reply = await pending;
  expect(reply.isError).toBe(true);
  expect(JSON.stringify(reply)).not.toContain('private-');
  await toggleTeams(service, true);
  expect((await service.teams.read(user)).teams[0]!.results).toHaveLength(0);
});

it('matches a full escaped Teams conclusion without relaxing other native call limits', async () => {
  const { call, registry, observe, session, team_id, assign, other, service } = await teamFixture();
  const task_id = await assign(other);
  const summary = '"'.repeat(32000);
  const args = {
    team_id,
    task_id,
    expected_task_version: 1,
    title: 'Draft',
    summary,
    request_key: operationId(),
  };
  expect((await call('publish_team_result', args, other)).isError).toBeFalsy();
  expect((await service.teams.read(user)).teams[0]!.results[0]!.summary.length).toBe(
    summary.length,
  );
  const id = operationId();
  observe(session, id, 'create_loop', args);
  expect(registry.match(session.threadId, id, 'create_loop', args)).toBeUndefined();
  const oversized = { ...args, summary: 'a'.repeat(262144) };
  observe(session, id, 'publish_team_result', oversized);
  expect(registry.match(session.threadId, id, 'publish_team_result', oversized)).toBeUndefined();
});
