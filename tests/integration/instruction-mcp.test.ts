import { expect, it } from 'vitest';
import { setupManaged } from './managed-mcp-helpers.js';
import { operationId } from './domain-helpers.js';

const edit = { content: 'private duty', enabled: true, expected_version: 0 };

it('requires a live matching call, limits personal writes and keeps instance proposals inert', async () => {
  const { service, managed, client, observe, call, session, other, records } = await setupManaged();
  expect((await client.listTools()).tools.some((t) => t.name.endsWith('_instructions'))).toBe(
    false,
  );
  const callId = operationId();
  observe(session, callId, 'get_effective_instructions', {});
  expect(
    await managed.callTool({
      name: 'get_effective_instructions',
      arguments: {},
      _meta: { callId, threadId: other.threadId },
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(
    (await call('set_session_instructions', { ...edit, thread_id: other.threadId })).isError,
  ).toBe(true);
  expect((await call('set_instance_instructions', { ...edit, confirmed: true })).isError).toBe(
    true,
  );
  expect((await call('set_instance_instructions', edit)).structuredContent).toMatchObject({
    status: 'confirmation_required',
    saved: false,
    before: { content: '' },
    after: { content: edit.content },
  });
  expect(service.instructions.read({ scope: 'instance' })).toMatchObject({
    version: 0,
    content: '',
  });
  expect((await call('set_session_instructions', edit)).structuredContent).toMatchObject({
    thread_id: session.threadId,
    version: 1,
  });
  expect((await call('set_session_instructions', edit)).structuredContent).toMatchObject({
    error: { code: 'INSTRUCTIONS_CONFLICT' },
  });
  expect((await call('get_effective_instructions')).structuredContent).toMatchObject({
    thread_id: session.threadId,
    revision: service.instructions.effective(session.threadId).revision,
    layers: [
      { scope: 'instance', content: '' },
      { scope: 'session', content: edit.content, version: 1 },
    ],
  });
  expect(
    JSON.stringify((await call('get_effective_instructions', {}, other)).structuredContent),
  ).not.toContain(edit.content);
  expect(
    records.some(
      (r) => r.event === 'instructions.tool_failed' && r.errorCode === 'MCP_SESSION_REQUIRED',
    ),
  ).toBe(true);
  expect(JSON.stringify(records)).not.toContain(edit.content);
});

it('checks the current team leader even on replay and reads team versions independently of member duties', async () => {
  const { service, session, other, call, records } = await setupManaged();
  const user = { kind: 'user' } as const;
  await service.teams.execute(user, {
    type: 'setEnabled',
    enabled: true,
    expectedVersion: 0,
    requestKey: operationId(),
  });
  const { teamId } = await service.teams.execute(user, {
    type: 'createTeam',
    name: 'private team',
    leaderThreadId: session.threadId,
    memberThreadIds: [other.threadId],
    memberRoles: [{ threadId: other.threadId, role: 'web', responsibility: 'private assignment' }],
    requestKey: operationId(),
  });
  const args = { ...edit, team_id: teamId!, request_key: operationId() };
  expect((await call('set_team_instructions', args, other)).structuredContent).toMatchObject({
    error: { code: 'TEAM_FORBIDDEN' },
  });
  for (const replayed of [false, true])
    expect((await call('set_team_instructions', args)).structuredContent).toMatchObject({
      team_id: teamId,
      version: 1,
      replayed,
    });
  expect(
    (await call('set_team_instructions', { ...args, content: '' })).structuredContent,
  ).toMatchObject({ error: { code: 'TEAM_REQUEST_CONFLICT' } });
  expect((await call('get_effective_instructions', {}, other)).structuredContent).toMatchObject({
    layers: [
      { scope: 'instance' },
      { scope: 'team', version: 1, content: edit.content, team_id: teamId },
      { scope: 'role', team_id: teamId, role: 'web', content: 'private assignment' },
      { scope: 'session' },
    ],
  });
  await service.teams.execute(user, {
    type: 'updateTeam',
    teamId: teamId!,
    name: 'private team',
    leaderThreadId: other.threadId,
    memberThreadIds: [],
    expectedVersion: 1,
    requestKey: operationId(),
  });
  expect((await call('set_team_instructions', args)).structuredContent).toMatchObject({
    error: { code: 'TEAM_FORBIDDEN' },
  });
  expect(
    (
      await call(
        'set_team_instructions',
        { ...args, request_key: operationId(), content: '', expected_version: 1 },
        other,
      )
    ).structuredContent,
  ).toMatchObject({ version: 2 });
  expect(service.instructions.effective(session.threadId).layers).toHaveLength(2);
  expect(service.instructions.effective(other.threadId).layers[1]).toMatchObject({
    isDefault: true,
    version: 2,
  });
  expect(records.filter((r) => r.event === 'instructions.saved')).toHaveLength(2);
  expect(JSON.stringify(records)).not.toContain('private');
});

it('separates a served MCP result from its Codex completion and ignores history after a restart', async () => {
  const { session, service, call, mcp, codex } = await setupManaged();
  const { threadId, turnId } = session;
  const { instructions } = service;
  const status = () => instructions.effective(threadId).status;
  const callId = operationId();
  const response = await call('get_effective_instructions', {}, session, callId);
  const content = response.content as { type: string; text: string }[];
  expect(JSON.parse(content[0]!.text)).toEqual(response.structuredContent);
  expect(status()).toBe('pending');
  const receipt = {
    type: 'mcpToolCall' as const,
    tool: 'get_effective_instructions',
    server: mcp.name,
    id: callId,
    arguments: {},
    environmentId: null,
    appContext: null,
    mcpAppUi: null,
    pluginId: null,
    readOnlyHint: true,
    error: null,
    durationMs: null,
    status: 'completed' as const,
    result: { content, structuredContent: null, _meta: null },
  };
  instructions.hooks.completeRead(threadId, turnId, receipt);
  expect(status()).toBe('verified');
  codex.reset();
  instructions.hooks.completeRead(threadId, turnId, receipt);
  expect(status()).toBe('pending');
});
