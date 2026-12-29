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
  expect(tools.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name)).toEqual([
    'list_team_members',
    'list_team_tasks',
    'list_team_inbox',
  ]);
  const answer = tools.find((tool) => tool.name === 'answer_team_internal_question')!;
  expect(answer.description).toMatch(/leaders only.*internal.*never answer/i);
  expect(Object.keys(answer.inputSchema.properties!).sort()).toEqual([
    'answer',
    'expected_version',
    'reason',
    'request_key',
    'task_id',
    'team_id',
  ]);
  const audience = tools.find((tool) => tool.name === 'set_team_result_audience')!;
  expect(audience.inputSchema.required?.slice().sort()).toEqual([
    'audience',
    'expected_version',
    'request_key',
    'result_id',
    'team_id',
  ]);
  const dispatch = tools.find((tool) => tool.name === 'dispatch_team_task')!;
  expect(dispatch.description).toMatch(/leaders only.*explicitly.*acceptance/i);
  expect(tools.find((tool) => tool.name === 'create_team_task')?.description).toContain(
    'parent_task_id',
  );
  expect(tools.find((tool) => tool.name === 'publish_team_result')?.description).toMatch(
    /use or review.*update_team_task/i,
  );
  expect(dispatch.inputSchema.required?.slice().sort()).toEqual([
    'expected_version',
    'request_key',
    'task_id',
    'team_id',
  ]);
  expect(Object.keys(dispatch.inputSchema.properties!).sort()).toEqual(
    [...dispatch.inputSchema.required!, 'instruction_revision'].sort(),
  );
  for (const tool of tools) {
    expect(tool.inputSchema.additionalProperties).toBe(false);
    if (!tool.annotations?.readOnlyHint) {
      expect(tool.inputSchema.required).toContain('request_key');
      expect(tool.annotations?.openWorldHint).toBeUndefined();
    }
  }
  expect((await client.listTools()).tools.some((tool) => tool.name.includes('_team_'))).toBe(false);
  const read = vi.spyOn(service.teams, 'managedPage');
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
  vi.spyOn(service.teams, 'managedPage').mockImplementationOnce(async (actor) => {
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
  expect(service.teams.status().unreadCount).toBe(0);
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
  expect(service.teams.status()).toMatchObject({ waitingCount: 0, unreadCount: 0 });
  expect((await call('list_team_tasks', { task_id: tasks[0]! })).structuredContent).toMatchObject({
    teams: [{ tasks: [{ status: 'blocked', waiting }] }],
  });
  // The same team can process two requests and select a result without a chat turn.
  const task_id = tasks[0]!;
  const task = { team_id, task_id };
  const internal = { team_id, task_id: tasks[1]! };
  const submit = await call(
    'submit_team_request',
    {
      ...internal,
      request_key: operationId(),
      kind: 'question',
      text: 'Private format?',
      expected_task_version: 5,
    },
    members[1]!,
  );
  const { item_id } = submit.structuredContent as { item_id: string };
  expect(item_id).toBeTruthy();
  const material = blocked.inbox!.find((i) => i.kind === 'result')!;
  const question = blocked.inbox!.find((i) => i.kind === 'question')!;
  const firstPage = await call('list_team_inbox', { limit: 1 });
  expect(firstPage.structuredContent).toMatchObject({
    next_after_item_id: material.id,
    automatic_batch: false,
    teams: [
      {
        team_id,
        team_version: 1,
        tasks: [{ task_id, task_version: 6, items: [{ item_id: material.id, version: 1 }] }],
      },
    ],
  });
  const handle = async (
    target: typeof task,
    id: string,
    taskVersion: number,
    resolution: ToolArguments,
  ) => {
    const args = {
      ...target,
      item_id: id,
      expected_version: 1,
      expected_team_version: 1,
      expected_task_version: taskVersion,
    };
    const take = await call('handle_team_inbox', {
      ...args,
      request_key: operationId(),
      resolution: { action: 'claim' },
    });
    expect(take.structuredContent).toMatchObject({ version: 2 });
    const command = { ...args, expected_version: 2, request_key: operationId(), resolution };
    expect((await call('handle_team_inbox', command)).structuredContent).toMatchObject({
      version: 3,
      replayed: false,
    });
    expect((await call('handle_team_inbox', command)).structuredContent).toMatchObject({
      version: 3,
      replayed: true,
    });
  };
  await handle(task, material.id, 6, { action: 'forward' });
  expect(
    (await call('list_team_inbox', { after_item_id: material.id, limit: 1 })).structuredContent,
  ).toMatchObject({ next_after_item_id: question.id });
  await handle(internal, item_id, 5, { action: 'answer', answer: 'Private choice' });
  const brief = { context: 'Print edition', impact: 'Cover color', recommendation: 'Blue' };
  await handle(task, question.id, 6, { action: 'forward', brief, options: ['Blue', 'Red'] });
  const personal = await service.teams.read(user, session.threadId);
  expect(personal).toMatchObject({
    waitingCount: 1,
    unreadCount: 1,
    teams: [{ tasks: [{ waiting: { brief } }], results: [{ summary: 'Ready to share' }] }],
  });
  expect(JSON.stringify(personal)).not.toMatch(/Private|inbox/);
  expect((await call('list_team_inbox')).structuredContent).toMatchObject({ teams: [] });
  expect((await call('list_team_inbox', { item_id })).structuredContent).toMatchObject({
    teams: [
      {
        tasks: [
          {
            decision_pending: true,
            items: [
              {
                history: [
                  { state: 'claimed' },
                  { state: 'answered', thread_id: session.threadId, answer: 'Private choice' },
                ],
              },
            ],
          },
        ],
      },
    ],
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

it('matches exact task plans before mapping them, rejecting forged decisions, dispatches and evidence', async () => {
  const { call, service, session, managed, observe, records } = await setupManaged();
  const execute = vi.spyOn(service.teams, 'execute').mockImplementation(async (_, command) => ({
    type: command.type,
    requestKey: command.requestKey,
    version: 2,
    replayed: false,
  }));
  const mutation = { team_id: 'release', request_key: operationId() };
  const task = { ...mutation, task_id: 'guide', expected_version: 1 };
  const evidence = {
    milestone: 'merged',
    url: 'https://example.org/private-merge',
    note: 'private-text',
  };
  const dependencies = [{ task_id: 'docs', milestone: 'published' }];
  const args = {
    ...task,
    parent_task_id: 'release-plan',
    deliverable: 'private-docs',
    deferred_until: '2027-01-02',
    dependencies,
    evidence: [evidence],
  };
  const invalid: ToolArguments[] = [
    { dispatch: true },
    { accepted: true },
    { answer: 'private-answer' },
    { decisions: [] },
    { decision_pending: false },
    { member_roles: [] },
    { waiting: { kind: 'user', reason: 'question', answer: 'private-answer' } },
    { waiting: { kind: 'other', target: 'team', reason: 'question', options: ['a'] } },
    { dependencies: [...dependencies, ...dependencies] },
    { dependencies: [{ ...dependencies[0], met: true }] },
    { evidence: [{ ...evidence, url: 'https://private-secret@example.org/' }] },
    { evidence: [{ ...evidence, verified: true }] },
    { deferred_until: '2027-02-29' },
  ];
  for (const change of invalid) {
    const reply = await call('update_team_task', { ...args, ...change });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('private-');
  }
  const callId = operationId();
  observe(session, callId, 'update_team_task', args);
  expect(
    await managed.callTool({
      name: 'update_team_task',
      _meta: { threadId: session.threadId, callId },
      arguments: { ...args, evidence: [{ ...evidence, note: evidence.note + ' ' }] },
    }),
  ).toMatchObject({ structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } } });
  expect(execute).not.toHaveBeenCalled();
  expect((await call('update_team_task', args)).isError).toBeFalsy();
  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'agent', ...session }),
    expect.objectContaining({
      type: 'updateTask',
      teamId: 'release',
      taskId: 'guide',
      expectedVersion: 1,
      parentTaskId: 'release-plan',
      deliverable: args.deliverable,
      deferredUntil: args.deferred_until,
      dependencies: [{ taskId: 'docs', milestone: 'published' }],
      evidence: [evidence],
    }),
  );
  const clear = {
    ...task,
    request_key: operationId(),
    parent_task_id: null,
    deliverable: null,
    deferred_until: null,
    dependencies: [],
    evidence: [],
  };
  expect((await call('update_team_task', clear)).isError).toBeFalsy();
  expect(execute.mock.calls.at(-1)?.[1]).toMatchObject({
    parentTaskId: null,
    deliverable: null,
    deferredUntil: null,
    dependencies: [],
    evidence: [],
  });
  const large = Array.from({ length: 20 }, (_, index) => ({
    ...evidence,
    url: evidence.url + index,
    note: 'x'.repeat(2000),
  }));
  expect(
    (
      await call('create_team_task', {
        ...mutation,
        request_key: operationId(),
        title: 'Guide',
        assignee_thread_id: session.threadId,
        dependencies,
        evidence: large,
        parent_task_id: 'plan',
        deferred_until: '2027-02-01',
        deliverable: 'PDF',
      })
    ).isError,
  ).toBeFalsy();
  expect(execute.mock.calls.at(-1)?.[1]).toMatchObject({
    type: 'createTask',
    parentTaskId: 'plan',
    deferredUntil: '2027-02-01',
    deliverable: 'PDF',
    dependencies: [{ taskId: 'docs', milestone: 'published' }],
    evidence: large,
  });
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('dispatches only the exact managed command and distinguishes transport outcomes from acceptance', async () => {
  const { call, managed, client, observe, session, other, service, records } = await setupManaged();
  const execute = vi.spyOn(service.teams, 'execute');
  const input = {
    team_id: 'private-team',
    task_id: 'private-task',
    expected_version: 2,
    request_key: operationId(),
  };
  const name = 'dispatch_team_task';
  const callId = operationId();
  const params = { name, arguments: input, _meta: { threadId: session.threadId, callId } };
  observe(session, callId, name, input);
  expect((await client.callTool(params)).isError).toBe(true);
  for (const change of [
    { message: 'private-text' },
    { assignee_thread_id: other.threadId },
    { accepted: true },
    { actor: { kind: 'user' } },
    { status: 'delivered' },
  ]) {
    const reply = await managed.callTool({ ...params, arguments: { ...input, ...change } });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('private-');
  }
  expect(
    await managed.callTool({ ...params, arguments: { ...input, expected_version: 3 } }),
  ).toMatchObject({
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(execute).not.toHaveBeenCalled();
  const operation = operationId();
  for (const status of ['pending', 'queued', 'delivered', 'unknown', 'failed'] as const) {
    const request_key = operationId();
    execute.mockResolvedValueOnce({
      type: 'dispatchTask',
      teamId: input.team_id,
      taskId: input.task_id,
      requestKey: request_key,
      version: 3,
      replayed: false,
      dispatch: {
        operationId: operation,
        assigneeThreadId: other.threadId,
        turnId: 'private-turn',
        status,
        accepted: false,
      },
    });
    const reply = await call(name, { ...input, request_key });
    expect(execute.mock.calls.at(-1)).toEqual([
      expect.objectContaining({
        kind: 'agent',
        ...session,
        callId: expect.any(String),
        assertCurrent: expect.any(Function),
      }),
      {
        type: 'dispatchTask',
        teamId: input.team_id,
        taskId: input.task_id,
        requestKey: request_key,
        expectedVersion: 2,
      },
    ]);
    expect(!!reply.isError).toBe(status === 'unknown' || status === 'failed');
    expect(reply.structuredContent).toEqual({
      team_id: input.team_id,
      task_id: input.task_id,
      version: 3,
      replayed: false,
      request_key,
      dispatch: { assignee_thread_id: other.threadId, status, accepted: false },
    });
    expect(JSON.stringify(records)).not.toContain(request_key);
  }
  expect(records).toContainEqual(
    expect.objectContaining({
      ...session,
      operationId: operation,
      event: 'mcp.team_completed',
      kind: name,
      state: 'unknown',
      outcome: 'unconfirmed',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('lets members split their own task, report evidence and deliver without contacting another session', async () => {
  const { call, assign, team_id, other, session, members, codex, records } = await teamFixture();
  const { starts, steers } = codex;
  const parent_task_id = await assign(other);
  const peer = members[1]!;
  const foreign = await assign(peer);
  const split = {
    team_id,
    parent_task_id,
    assignee_thread_id: other.threadId,
    title: 'private-subtask',
    request_key: operationId(),
  };
  for (const change of [
    { parent_task_id: foreign },
    { assignee_thread_id: peer.threadId },
    { assignee_thread_id: null },
  ]) {
    expect((await call('create_team_task', { ...split, ...change }, other)).isError).toBe(true);
  }
  const created = await call('create_team_task', split, other);
  expect(created.structuredContent).toMatchObject({ version: 1, replayed: false });
  const { task_id } = created.structuredContent as { task_id: string };
  expect((await call('create_team_task', split, other)).structuredContent).toMatchObject({
    task_id,
    replayed: true,
  });
  const task = { team_id, task_id };
  const dependencies = [{ task_id, milestone: 'merged' }];
  const plan = await call(
    'create_team_task',
    {
      team_id,
      title: 'Publish release',
      assignee_thread_id: peer.threadId,
      deliverable: 'Release link',
      dependencies,
      request_key: operationId(),
    },
    session,
  );
  const downstream = { team_id, task_id: (plan.structuredContent as { task_id: string }).task_id };
  const read = async () => (await call('list_team_tasks', downstream, peer)).structuredContent;
  expect(await read()).toMatchObject({
    teams: [
      { tasks: [{ dependencies, unmet_dependencies: dependencies, deliverable: 'Release link' }] },
    ],
  });
  expect(JSON.stringify(await read())).not.toContain('private-');
  expect(
    (await call('list_team_tasks', { task_id: parent_task_id }, other)).structuredContent,
  ).toMatchObject({ teams: [{ tasks: [{ open_child_count: 1 }] }] });
  const close = await call(
    'update_team_task',
    {
      team_id,
      task_id: parent_task_id,
      expected_version: 1,
      status: 'done',
      request_key: operationId(),
    },
    other,
  );
  expect(close.structuredContent).toMatchObject({ error: { code: 'TEAM_TASK_CHILDREN' } });
  const advance = await call(
    'update_team_task',
    {
      ...downstream,
      expected_version: 1,
      status: 'in_progress',
      request_key: operationId(),
    },
    peer,
  );
  expect(advance.structuredContent).toMatchObject({
    error: { code: 'TEAM_TASK_DEPENDENCY', message: expect.stringContaining('unmet_dependencies') },
  });
  const evidence = [
    { milestone: 'merged', url: 'https://example.org/private-merge', note: 'private-note' },
  ];
  const report = {
    ...task,
    expected_version: 1,
    status: 'in_progress',
    evidence,
    request_key: operationId(),
  };
  expect((await call('update_team_task', report, peer)).isError).toBe(true);
  expect((await call('update_team_task', report, other)).structuredContent).toMatchObject({
    version: 2,
  });
  expect((await call('list_team_tasks', task, other)).structuredContent).toMatchObject({
    teams: [{ tasks: [{ parent_task_id, evidence }] }],
  });
  const cleared = await read();
  expect(cleared).toMatchObject({ teams: [{ tasks: [{ status: 'assigned', dependencies }] }] });
  expect(JSON.stringify(cleared)).not.toContain('private-');
  expect(cleared).not.toMatchObject({ teams: [{ tasks: [{ unmet_dependencies: dependencies }] }] });
  expect(
    (
      await call(
        'publish_team_result',
        {
          ...task,
          expected_task_version: 2,
          title: 'Review',
          summary: 'private-conclusion',
          request_key: operationId(),
        },
        other,
      )
    ).isError,
  ).toBeFalsy();
  expect(
    (
      await call(
        'update_team_task',
        { ...task, expected_version: 2, evidence: [], request_key: operationId() },
        other,
      )
    ).isError,
  ).toBeFalsy();
  expect(await read()).toMatchObject({
    teams: [{ tasks: [{ status: 'assigned', unmet_dependencies: dependencies }] }],
  });
  expect(codex).toMatchObject({ starts, steers });
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('reports user choices and exposes only the current answer for the assignee to confirm', async () => {
  const { call, service, team_id, assign, other, session, members, records } = await teamFixture();
  await service.teams.execute(user, {
    type: 'updateTeam',
    teamId: team_id,
    expectedVersion: 1,
    name: 'Release',
    leaderThreadId: session.threadId,
    memberThreadIds: members.map((m) => m.threadId),
    memberRoles: [
      { threadId: other.threadId, role: 'Editor', responsibility: 'Check copy' },
      { threadId: session.threadId, role: 'private-lead' },
    ],
    requestKey: operationId(),
  });
  const task_id = await assign(other);
  const task = { team_id, task_id };
  const waiting = { kind: 'user', reason: 'private-question', options: ['A', 'B'] };
  const version = await call(
    'update_team_task',
    { ...task, expected_version: 1, status: 'blocked', waiting, request_key: operationId() },
    other,
  );
  expect(version.structuredContent).toMatchObject({ version: 2 });
  const blocked = await call('list_team_tasks', task, other);
  expect(blocked.structuredContent).toMatchObject({
    teams: [
      {
        member_roles: [{ thread_id: other.threadId, role: 'Editor', responsibility: 'Check copy' }],
        tasks: [{ waiting }],
      },
    ],
  });
  expect(JSON.stringify(blocked)).not.toContain('private-lead');
  const brief = { context: 'private-edition', impact: 'private-delay', recommendation: 'B' };
  const refer = await call('set_team_waiting_audience', {
    ...task,
    expected_version: 2,
    audience: 'user',
    brief,
    request_key: operationId(),
  });
  expect(refer.structuredContent).toMatchObject({ version: 3 });
  const decision = { type: 'decideTask', teamId: team_id, taskId: task_id } as const;
  await service.teams.execute(user, {
    ...decision,
    expectedVersion: 3,
    answer: 'private-old',
    requestKey: operationId(),
  });
  await service.teams.execute(user, {
    ...decision,
    expectedVersion: 4,
    answer: 'B',
    reason: 'private-reason',
    requestKey: operationId(),
  });
  const current = await call('list_team_tasks', task, other);
  expect(current.structuredContent).toMatchObject({
    teams: [
      {
        tasks: [
          {
            version: 5,
            decision_pending: true,
            latest_decision: {
              brief,
              question: waiting.reason,
              answer: 'B',
              reason: 'private-reason',
              answered_by: 'user',
            },
          },
        ],
      },
    ],
  });
  for (const hidden of ['private-old', other.turnId, 'source'])
    expect(JSON.stringify(current)).not.toContain(hidden);
  const accept = {
    ...task,
    expected_version: 5,
    decision_version: 5,
    status: 'in_progress',
    request_key: operationId(),
  };
  expect((await call('update_team_task', accept, session)).structuredContent).toMatchObject({
    error: { code: 'TEAM_TASK_ACCEPTANCE' },
  });
  expect((await call('update_team_task', accept, other)).structuredContent).toMatchObject({
    version: 6,
  });
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('keeps each result revision internal by default and lets only the leader reroute it', async () => {
  const {
    call,
    service,
    team_id,
    assign,
    other,
    session,
    records,
    client,
    managed,
    observe,
    codex,
  } = await teamFixture();
  const { starts, steers } = codex;
  const task_id = await assign(other);
  const publish = {
    team_id,
    task_id,
    expected_task_version: 1,
    title: 'Release guide',
    summary: 'private-guide',
    request_key: operationId(),
  };
  const created = await call('publish_team_result', publish, other);
  const { result_id } = created.structuredContent as { result_id: string };
  expect(result_id).toBeTruthy();
  const read = async (owner = other) =>
    (await call('list_team_tasks', { result_id }, owner)).structuredContent;
  expect(await read()).toMatchObject({
    teams: [{ results: [{ version: 1, audience: 'leader', summary: publish.summary }] }],
  });
  expect(service.teams.status().unreadCount).toBe(0);
  const name = 'set_team_result_audience';
  const share = {
    team_id,
    result_id,
    expected_version: 1,
    audience: 'user',
    request_key: operationId(),
  };
  const callId = operationId();
  observe(session, callId, name, share);
  const params = { name, arguments: share, _meta: { threadId: session.threadId, callId } };
  expect((await client.callTool(params)).isError).toBe(true);
  expect(
    (await managed.callTool({ ...params, arguments: { ...share, audience: 'leader' } }))
      .structuredContent,
  ).toMatchObject({ error: { code: 'MCP_SESSION_REQUIRED' } });
  const invalid: ToolArguments[] = [
    { audience: 'private-invalid' },
    { summary: 'private-tamper' },
    { read_version: 1 },
    { task_id },
  ];
  for (const change of invalid) {
    const reply = await call(name, { ...share, ...change });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('private-');
  }
  expect((await call(name, share, other)).structuredContent).toMatchObject({
    error: { code: 'TEAM_FORBIDDEN' },
  });
  expect((await call(name, share)).structuredContent).toMatchObject({
    result_id,
    version: 2,
    replayed: false,
  });
  expect((await call(name, share)).structuredContent).toMatchObject({
    result_id,
    version: 2,
    replayed: true,
  });
  expect(
    (await call(name, { ...share, request_key: operationId(), audience: 'leader' }))
      .structuredContent,
  ).toMatchObject({ error: { code: 'TEAM_VERSION_CONFLICT' } });
  const visible = await read(session);
  expect(visible).toMatchObject({
    teams: [{ results: [{ version: 2, audience: 'user', summary: publish.summary }] }],
  });
  expect(service.teams.status().unreadCount).toBe(1);
  const latest = async () => (await service.teams.read(user)).teams[0]!.results[0]!;
  expect((await latest()).readVersion).toBe(0);
  const withdraw = {
    ...share,
    expected_version: 2,
    audience: 'leader',
    request_key: operationId(),
  };
  expect((await call(name, withdraw)).structuredContent).toMatchObject({ version: 3 });
  expect(service.teams.status().unreadCount).toBe(0);
  const direct = {
    ...publish,
    result_id,
    expected_version: 3,
    audience: 'user',
    request_key: operationId(),
  };
  expect((await call('publish_team_result', direct, other)).structuredContent).toMatchObject({
    error: { code: 'TEAM_FORBIDDEN' },
  });
  expect(
    (await call(name, { ...share, expected_version: 3, request_key: operationId() }))
      .structuredContent,
  ).toMatchObject({ version: 4 });
  expect(service.teams.status().unreadCount).toBe(1);
  const revise = { ...publish, result_id, expected_version: 4, request_key: operationId() };
  expect((await call('publish_team_result', revise, other)).structuredContent).toMatchObject({
    version: 5,
  });
  expect(await latest()).toMatchObject({
    audience: 'leader',
    readVersion: 0,
    history: [
      { audience: 'user' },
      { audience: 'leader' },
      { audience: 'user' },
      { audience: 'leader' },
    ],
  });
  expect(service.teams.status().unreadCount).toBe(0);
  const forUser = { ...publish, audience: 'user', request_key: operationId() };
  expect((await call('publish_team_result', forUser, other)).isError).toBe(true);
  const own = await assign(session);
  expect(
    (await call('publish_team_result', { ...forUser, task_id: own }, session)).isError,
  ).toBeFalsy();
  expect(service.teams.status().unreadCount).toBe(1);
  await toggleTeams(service, false);
  expect((await call(name, share)).structuredContent).toMatchObject({
    error: { code: 'TEAMS_DISABLED' },
  });
  expect(codex).toMatchObject({ starts, steers });
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('queues one leader dispatch, rechecks its receipt and requires acceptance from the current owner', async () => {
  const { call, assign, team_id, session, other, codex, records, members } = await teamFixture();
  const { starts } = codex;
  const steer = vi.spyOn(codex, 'steerTurn');
  const task_id = await assign(other);
  const task = { team_id, task_id };
  const input = { ...task, expected_version: 1, request_key: operationId() };
  const send = () => call('dispatch_team_task', input);
  expect((await call('dispatch_team_task', input, other)).isError).toBe(true);
  expect(steer).not.toHaveBeenCalled();
  const dispatched = await send();
  const dispatch = { assignee_thread_id: other.threadId, status: 'queued', accepted: false };
  expect(dispatched.structuredContent).toMatchObject({ ...task, dispatch, replayed: false });
  const replay = await send();
  expect(replay.structuredContent).toMatchObject({ ...task, dispatch, replayed: true });
  const { version } = replay.structuredContent as { version: number };
  expect((await call('list_team_tasks', task, other)).structuredContent).toMatchObject({
    teams: [{ tasks: [{ task_id, dispatch, version, status: 'assigned' }] }],
  });
  const accept = {
    ...task,
    expected_version: version,
    status: 'in_progress',
    request_key: operationId(),
  };
  expect((await call('update_team_task', accept, session)).isError).toBe(true);
  const taken = await call('update_team_task', accept, other);
  expect(taken.isError).toBeFalsy();
  expect((await call('list_team_tasks', task)).structuredContent).toMatchObject({
    teams: [
      { tasks: [{ task_id, dispatch: { ...dispatch, accepted: true }, status: 'in_progress' }] },
    ],
  });
  const reassign = {
    ...task,
    expected_version: (taken.structuredContent as { version: number }).version,
    assignee_thread_id: members[1]!.threadId,
    request_key: operationId(),
  };
  expect((await call('update_team_task', reassign)).isError).toBeFalsy();
  expect((await send()).isError).toBe(true);
  expect((await call('list_team_tasks', task, other)).structuredContent).toEqual({ teams: [] });
  expect(steer).toHaveBeenCalledTimes(1);
  expect(steer.mock.calls[0]?.slice(0, 3)).toEqual([
    other.threadId,
    other.turnId,
    expect.stringContaining(session.threadId),
  ]);
  expect(codex.starts).toBe(starts);
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('routes member questions through leader review and never answers on behalf of the user', async () => {
  const { call, service, team_id, assign, other, session, records, codex } = await teamFixture();
  const { starts, steers } = codex;
  const task_id = await assign(other);
  const task = { team_id, task_id };
  const write = (expected_version: number) => ({
    ...task,
    expected_version,
    request_key: operationId(),
  });
  const waiting = { kind: 'user', reason: 'private-edition', options: ['A', 'B'] };
  const blocked = { ...write(1), status: 'blocked', waiting };
  const route = 'set_team_waiting_audience';
  const decide = 'answer_team_internal_question';
  const listed = async () => (await call('list_team_tasks', task, other)).structuredContent;
  expect(
    (
      await call(
        'update_team_task',
        { ...blocked, waiting: { ...waiting, audience: 'user' } },
        other,
      )
    ).isError,
  ).toBe(true);
  expect((await call('update_team_task', blocked, other)).structuredContent).toMatchObject({
    version: 2,
  });
  expect(await listed()).toMatchObject({
    teams: [{ tasks: [{ waiting: { ...waiting, audience: 'leader' } }] }],
  });
  expect(service.teams.status().waitingCount).toBe(0);
  const brief = {
    context: 'private-context',
    impact: 'private-impact',
    recommendation: 'private-recommendation',
  };
  const share = { ...write(2), audience: 'user', brief };
  const badRoutes: ToolArguments[] = [
    { audience: 'user' },
    { audience: 'leader', brief },
    { audience: 'user', brief: { ...brief, context: ' ' } },
    { audience: 'user', brief: { ...brief, impact: 'x'.repeat(1001) } },
    { audience: 'user', brief: { context: brief.context, impact: brief.impact } },
    { audience: 'user', brief: { ...brief, answer: 'B' } },
  ];
  for (const input of badRoutes) {
    const reply = await call(route, { ...write(2), ...input });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('private-');
  }
  expect(
    (
      await call('update_team_task', {
        ...write(2),
        status: 'blocked',
        waiting: { ...waiting, brief },
      })
    ).isError,
  ).toBe(true);
  const answer = { ...write(2), answer: 'B', reason: 'private-review' };
  expect((await call(route, share, other)).isError).toBe(true);
  expect((await call(decide, answer, other)).isError).toBe(true);
  const invalid: ToolArguments[] = [
    { actor: { kind: 'user' } },
    { answered_by: 'user' },
    { audience: 'user' },
    { accepted: true },
  ];
  for (const extra of invalid) {
    const reply = await call(decide, { ...answer, ...extra });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('private-');
  }
  expect((await call(route, share)).structuredContent).toMatchObject({ version: 3 });
  expect((await call(route, share)).structuredContent).toMatchObject({
    version: 3,
    replayed: true,
  });
  expect(service.teams.status().waitingCount).toBe(1);
  expect((await call(decide, { ...answer, ...write(3) })).isError).toBe(true);
  expect(await listed()).toMatchObject({
    teams: [{ tasks: [{ waiting: { ...waiting, audience: 'user', brief } }] }],
  });
  expect((await call(route, { ...write(3), audience: 'leader' })).structuredContent).toMatchObject({
    version: 4,
  });
  const reply = { ...answer, ...write(4) };
  expect((await call(decide, reply)).structuredContent).toMatchObject({ version: 5 });
  expect((await call(decide, reply)).structuredContent).toMatchObject({
    version: 5,
    replayed: true,
  });
  expect(await listed()).toMatchObject({
    teams: [
      {
        tasks: [
          {
            decision_pending: true,
            latest_decision: {
              answer: 'B',
              answered_by: 'leader',
              audience: 'leader',
              reason: answer.reason,
            },
          },
        ],
      },
    ],
  });
  const saved = (await service.teams.read(user)).teams[0]!.tasks[0]!.decisions?.at(-1);
  expect(saved?.answeredBy).toEqual({ kind: 'agent', threadId: session.threadId });
  await service.teams.execute(user, {
    type: 'decideTask',
    teamId: team_id,
    taskId: task_id,
    expectedVersion: 5,
    answer: 'A',
    requestKey: operationId(),
  });
  expect((await call(decide, { ...answer, ...write(6) })).isError).toBe(true);
  expect(await listed()).toMatchObject({
    teams: [{ tasks: [{ latest_decision: { answer: 'A', answered_by: 'user' } }] }],
  });
  expect(codex).toMatchObject({ starts, steers });
  expect(JSON.stringify(records)).not.toContain('private-');
});

it('restricts inbox writes to the managed leader and returns only targeted requests for more information', async () => {
  const { call, assign, other, members, team_id, records, service, session } = await teamFixture();
  const task_id = await assign(other);
  const task = { task_id, team_id };
  const ask = {
    ...task,
    request_key: operationId(),
    kind: 'collaboration',
    text: 'private-topic',
    expected_task_version: 1,
  };
  const { item_id } = (await call('submit_team_request', ask, other)).structuredContent as {
    item_id: string;
  };
  expect(item_id).toBeTruthy();
  expect((await call('list_team_inbox', {}, other)).structuredContent).toMatchObject({
    error: { code: 'TEAM_FORBIDDEN' },
  });
  expect((await call('list_team_inbox', { limit: 26 })).isError).toBe(true);
  const take = {
    ...task,
    item_id,
    expected_version: 1,
    expected_team_version: 1,
    expected_task_version: 1,
    request_key: operationId(),
    resolution: { action: 'claim' },
  };
  expect((await call('handle_team_inbox', take, other)).isError).toBe(true);
  expect((await call('handle_team_inbox', { ...take, actor: session.threadId })).isError).toBe(
    true,
  );
  expect((await call('handle_team_inbox', take)).structuredContent).toMatchObject({ version: 2 });
  const info = {
    ...take,
    expected_version: 2,
    request_key: operationId(),
    resolution: { action: 'request_info', note: 'private-info' },
  };
  expect((await call('handle_team_inbox', info)).structuredContent).toMatchObject({ version: 3 });
  expect((await call('handle_team_inbox', take)).structuredContent).toMatchObject({
    error: { code: 'TEAM_VERSION_CONFLICT' },
  });
  expect((await call('list_team_tasks', task, other)).structuredContent).toMatchObject({
    teams: [{ tasks: [{ information_requests: [{ item_id, note: 'private-info', version: 3 }] }] }],
  });
  expect(JSON.stringify(await call('list_team_tasks', {}, members[1]!))).not.toContain(
    'private-info',
  );
  expect(
    (
      await call(
        'submit_team_request',
        {
          ...ask,
          item_id,
          expected_version: 3,
          request_key: operationId(),
          text: 'private-supply',
        },
        other,
      )
    ).structuredContent,
  ).toMatchObject({ item_id, version: 4 });
  expect((await call('list_team_inbox', { state: 'pending' })).structuredContent).toMatchObject({
    teams: [
      {
        tasks: [{ items: [{ item_id, state: 'pending', history: [{ note: 'private-supply' }] }] }],
      },
    ],
  });
  await toggleTeams(service, false);
  expect((await call('list_team_inbox')).structuredContent).toMatchObject({
    error: { code: 'TEAMS_DISABLED' },
  });
  expect(JSON.stringify(records)).not.toMatch(/private-topic|private-info|private-supply/);
});

it('binds assignment cursors to caller, query and current state and never hydrates snapshots', async () => {
  const { assign, team_id, session, other, members, call, service, records } = await teamFixture();
  const first = await assign(other);
  const hidden = await assign(members[1]!);
  const last = await assign(other);
  const full = vi.spyOn(service.teams, 'read');
  const args = { team_id, limit: 1 };
  const read = async (input: ToolArguments, actor = other) =>
    (await call('list_team_tasks', input, actor)).structuredContent as { next_cursor?: string };
  const a = await read(args);
  expect(a).toMatchObject({
    teams: [{ role: 'member', tasks: [{ task_id: first }] }],
    next_cursor: expect.any(String),
  });
  const cursor = String(a.next_cursor);
  const b = await read({ ...args, cursor });
  expect(b).toMatchObject({ teams: [{ tasks: [{ task_id: last }] }] });
  expect(b).not.toHaveProperty('next_cursor');
  expect(JSON.stringify([a, b])).not.toContain(hidden);
  const conflict = { error: { code: 'TEAM_VERSION_CONFLICT' } };
  expect(await read({ ...args, cursor }, session)).toMatchObject(conflict);
  expect(await read({ cursor })).toMatchObject(conflict);
  expect(await read({ ...args, cursor: cursor + 'x' })).toMatchObject(conflict);
  const leader = await read(args, session);
  expect(await read({ ...args, cursor: String(leader.next_cursor) }, session)).toMatchObject({
    teams: [{ tasks: [{ task_id: hidden }] }],
  });
  expect((await call('list_team_tasks', { limit: 51 })).isError).toBe(true);
  expect((await call('list_team_tasks', { limit: 0 })).isError).toBe(true);
  expect(full).not.toHaveBeenCalled();
  await service.teams.execute(user, {
    type: 'updateTask',
    teamId: team_id,
    taskId: last,
    assigneeThreadId: members[1]!.threadId,
    expectedVersion: 1,
    requestKey: operationId(),
  });
  expect(await read({ ...args, cursor })).toMatchObject(conflict);
  expect(JSON.stringify(await read({ team_id }))).not.toContain(last);
  await service.teams.execute(user, {
    type: 'updateTeam',
    teamId: team_id,
    name: 'Release',
    leaderThreadId: session.threadId,
    memberThreadIds: [members[1]!.threadId],
    requestKey: operationId(),
    expectedVersion: 1,
  });
  expect(await read({ team_id })).toEqual({ teams: [] });
  expect(JSON.stringify(await read({ ...args, cursor }))).not.toContain(first);
  expect(JSON.stringify(records)).not.toContain(cursor);
  await toggleTeams(service, false);
  expect(await read({ ...args, cursor })).toMatchObject({ error: { code: 'TEAMS_DISABLED' } });
});

it('continues the scoped inbox after closing the anchor without reading unrelated task bodies', async () => {
  const { assign, other, team_id, call, service, db } = await teamFixture();
  const a = await assign(other);
  const b = await assign(other);
  const query = db.database.$client.prepare(
    'INSERT INTO team_inbox(id,task_id,version,body) VALUES(?,?,1,?)',
  );
  const body = (text: string) =>
    JSON.stringify({
      kind: 'collaboration',
      state: 'pending',
      source: { threadId: other.threadId, projectId: 'project' },
      text,
      history: [
        { state: 'claimed', actor: user, note: 'private-history' },
        { state: 'pending', actor: user, note: 'visible' },
      ],
    });
  query.run('b', b, body('private-second'));
  query.run('a', a, body('first'));
  query.run('c', a, body('third'));
  const full = vi.spyOn(service.teams, 'read');
  const list = async (args: ToolArguments) =>
    (await call('list_team_inbox', { team_id, limit: 1, ...args })).structuredContent;
  const start = await list({});
  expect(start).toMatchObject({
    next_after_item_id: 'a',
    teams: [{ tasks: [{ task_id: a, items: [{ item_id: 'a', history: [{ note: 'visible' }] }] }] }],
  });
  expect(JSON.stringify(start)).not.toMatch(/private-second|private-history/);
  db.database.$client.exec(
    "UPDATE team_inbox SET body=json_set(body,'$.state','kept') WHERE id='a';UPDATE teams_state SET version=version+1",
  );
  expect(await list({ after_item_id: 'a' })).toMatchObject({ next_after_item_id: 'c' });
  expect(await list({ after_item_id: 'c' })).toMatchObject({
    teams: [{ tasks: [{ task_id: b, items: [{ item_id: 'b' }] }] }],
  });
  expect(await list({ after_item_id: 'a', task_id: b })).toMatchObject({
    error: { code: 'TEAM_VERSION_CONFLICT' },
  });
  expect(JSON.stringify(await list({ item_id: 'a' }))).toContain('private-history');
  expect(full).not.toHaveBeenCalled();
});

it('routes a manual verification separately through the managed leader', async () => {
  const { call, team_id, assign, other, service } = await teamFixture();
  const task_id = await assign(other);
  const task = { team_id, task_id };
  await call(
    'update_team_task',
    {
      ...task,
      expected_version: 1,
      request_key: operationId(),
      status: 'blocked',
      waiting: { kind: 'user', reason: 'Edge keyboard' },
    },
    other,
  );
  const acceptance = { steps: 'Type and rotate', expected: 'Composer stays visible' };
  const route = {
    ...task,
    expected_version: 2,
    request_key: operationId(),
    audience: 'user',
    request_type: 'acceptance',
    acceptance,
  };
  expect((await call('set_team_waiting_audience', route, other)).isError).toBe(true);
  expect((await call('set_team_waiting_audience', route)).structuredContent).toMatchObject({
    version: 3,
  });
  await service.teams.execute(user, {
    type: 'decideTask',
    teamId: team_id,
    taskId: task_id,
    expectedVersion: 3,
    outcome: 'issue',
    answer: 'Overlap',
    requestKey: operationId(),
  });
  expect((await call('list_team_tasks', task, other)).structuredContent).toMatchObject({
    teams: [
      {
        tasks: [
          {
            latest_decision: {
              request_type: 'acceptance',
              acceptance,
              outcome: 'issue',
              answer: 'Overlap',
            },
          },
        ],
      },
    ],
  });
});

it('restricts final_result to the managed leader and a shared revision of the same task', async () => {
  const { call, team_id, assign, other } = await teamFixture();
  const task_id = await assign(other);
  const task = { team_id, task_id };
  const created = await call(
    'publish_team_result',
    {
      ...task,
      expected_task_version: 1,
      request_key: operationId(),
      title: 'Guide',
      summary: 'Review',
    },
    other,
  );
  const { result_id } = created.structuredContent as { result_id: string };
  const pin = {
    ...task,
    expected_version: 1,
    request_key: operationId(),
    final_result: { result_id, version: 2 },
  };
  await call('set_team_result_audience', {
    team_id,
    result_id,
    expected_version: 1,
    request_key: operationId(),
    audience: 'user',
  });
  expect((await call('update_team_task', pin, other)).isError).toBe(true);
  expect(
    (await call('update_team_task', { ...pin, final_result: { result_id, version: 1 } })).isError,
  ).toBe(true);
  expect((await call('update_team_task', pin)).structuredContent).toMatchObject({ version: 2 });
  expect((await call('list_team_tasks', task, other)).structuredContent).toMatchObject({
    teams: [
      {
        tasks: [{ final_result: { result_id, title: 'Guide', version: 2 } }],
        results: [{ final_version: 2 }],
      },
    ],
  });
  expect(
    (
      await call('update_team_task', {
        ...pin,
        request_key: operationId(),
        expected_version: 2,
        final_result: null,
      })
    ).structuredContent,
  ).toMatchObject({ version: 3 });
});
