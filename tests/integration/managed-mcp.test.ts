import { withAgentNotifications } from '../../src/server/agent-notifications.js';
import { hashedOperationKey } from '../../src/server/mcp/tools.js';
import { afterEach, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { packageInfo } from '../../src/cli/paths.js';
import { ManagedMcpCalls, type ManagedSessionTool } from '../../src/codex/managed-mcp.js';
import type { ThreadItem } from '../../src/codex/generated/v2/ThreadItem.js';
import type { Operation, ServerMessage } from '../../src/shared/types.js';
import type { SessionLoop } from '../../src/shared/session-loop.js';
import { GatewayService } from '../../src/server/service.js';
import { captureLogger } from '../fixtures/logging.js';
import { startManagedMcp } from '../../src/server/mcp/server.js';
import type { ManagedRestartController } from '../../src/server/restart-continuation.js';
import { deferred, harness, operationId } from './domain-helpers.js';
import { AppError } from '../../src/shared/errors.js';
import { CodexError } from '../../src/codex/transport.js';
import { request as httpRequest } from 'node:http';
import { startGateway } from '../../src/server/main.js';
import { parseConfig } from '../../src/server/config.js';
import { join } from 'node:path';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup(
  logger?: ReturnType<typeof captureLogger>['logger'],
  withUnassigned = false,
  restart?: ManagedRestartController,
) {
  const ctx = harness(logger, { withUnassigned });
  cleanup.push(ctx.close);
  const mcp = await startManagedMcp({
    service: () => ctx.service,
    instance: { build: packageInfo, updates: {}, diagnostics: () => ctx.codex.diagnostics() },
    publicOrigin: 'http://127.0.0.1:8787',
    logger,
    restart,
  });
  cleanup.push(mcp.close);
  const client = new Client({ name: 'covro-test', version: '1' });
  cleanup.push(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url)));
  return { ...ctx, mcp, client };
}

it('supports standard MCP discovery without authentication and advertises exactly the confirmed tools', async () => {
  const { client, mcp } = await setup();
  expect(mcp.name).toMatch(/^covro_[a-f0-9]{32}$/);
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(['list_projects', 'create_session']);
  expect(tools[0]!.annotations?.readOnlyHint).toBe(true);
  expect(tools[1]!.inputSchema.required).toEqual(['project_id', 'prompt']);
  expect(tools[1]!.inputSchema.additionalProperties).toBe(false);
  const reply = await client.callTool({ name: 'list_projects', arguments: {} });
  expect(reply.structuredContent).toMatchObject({
    projects: [{ project_id: 'project', name: '测试项目', available: true }],
  });
  expect(reply.content).toEqual([{ type: 'text', text: JSON.stringify(reply.structuredContent) }]);
});

it('creates and submits through the gateway, forwarding Codex metadata for durable deduplication', async () => {
  const { client, service, codex } = await setup();
  const params = {
    name: 'create_session',
    arguments: { project_id: 'project', prompt: 'Complete the initial task' },
    _meta: { threadId: 'calling-thread', callId: 'calling-tool' },
  };
  const reply = await client.callTool(params);
  expect(reply).toMatchObject({
    structuredContent: {
      status: 'acknowledged',
      stage: 'submitted',
      thread_id: 'thread-1',
      turn_id: 'turn-1',
    },
  });
  expect(await client.callTool(params)).toEqual(reply);
  expect(codex.creates).toBe(1);
  expect(codex.starts).toBe(1);
  expect(await service.getThread('thread-1')).toMatchObject({
    managed: true,
    historyVisible: true,
    status: 'running',
  });
});

it('requires explicit scope and never falls back to a workspace on invalid input', async () => {
  const { client, codex, project, directory } = await setup(undefined, true);
  rmSync(project, { recursive: true });
  for (const args of [
    { project_id: 'project' },
    { project_id: null, prompt: ' \n\t ' },
    { project_id: null, prompt: 'Task', cwd: '/' },
    { prompt: 'Task' },
    ...['', ' ', '@unassigned', 'missing', 'project', false, 0, {}].map((project_id) => ({
      project_id,
      prompt: 'Task',
    })),
  ])
    expect(
      await client.callTool({
        name: 'create_session',
        arguments: { ...args, request_key: operationId() },
      }),
    ).toMatchObject({
      isError: true,
    });
  expect(codex.creates).toBe(0);
  expect(existsSync(join(directory, 'workspaces'))).toBe(false);
});

it.each(['project', null])(
  'persists the MCP notification preset for %s before even a synchronous first completion',
  async (project_id) => {
    const { logger, records } = captureLogger();
    const { client, service, codex } = await setup(logger, true);
    const events: ServerMessage[] = [];
    service.subscribeOverview((event) => events.push(event));
    codex.onStart = (id, turn) => codex.complete(id, turn.id);
    const args = { project_id, prompt: 'Private prompt', request_key: operationId() };
    const create = (notifications?: unknown) =>
      client.callTool({
        name: 'create_session',
        arguments: { ...args, notifications },
      });
    for (const invalid of ['false', 0, null])
      expect(await create(invalid)).toMatchObject({ isError: true });
    expect(codex.creates).toBe(0);
    const first = await create(false);
    expect(first.structuredContent).toMatchObject({
      status: 'acknowledged',
      project_id,
      thread_id: 'thread-1',
      stage: 'submitted',
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'turnCompletion',
        payload: expect.objectContaining({ threadId: 'thread-1', notificationsMuted: true }),
      }),
    );
    expect((await service.getThread('thread-1')).notificationsMuted).toBe(true);
    expect(await create(false)).toEqual(first);
    for (const notifications of [true, undefined])
      expect(await create(notifications)).toMatchObject({
        isError: true,
        structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
      });
    service.setThreadNotifications('thread-1', true);
    expect(await create(false)).toEqual(first);
    expect((await service.getThread('thread-1')).notificationsMuted).toBeFalsy();
    expect(codex.creates).toBe(1);
    expect(codex.starts).toBe(1);
    expect(records.filter((row) => row.event === 'thread.notifications_changed')).toMatchObject([
      { threadId: 'thread-1', operationId: args.request_key, state: 'agent_only' },
      { threadId: 'thread-1', state: 'normal' },
    ]);
    expect(JSON.stringify(records)).not.toContain(args.prompt);
  },
);

it('does not send the first prompt when the requested mute cannot be saved', async () => {
  const { logger, records } = captureLogger();
  const { client, db, codex, service } = await setup(logger);
  db.database.$client.exec(`CREATE TRIGGER fail_mute BEFORE INSERT ON preferences
    BEGIN SELECT RAISE(ABORT, 'private database details'); END;`);
  const call = {
    name: 'create_session',
    arguments: {
      project_id: 'project',
      prompt: 'Private task',
      notifications: false,
      request_key: operationId(),
    },
  };
  const first = await client.callTool(call);
  expect(first).toMatchObject({
    isError: true,
    structuredContent: {
      stage: 'created',
      thread_id: 'thread-1',
      status: 'failed',
      error: { code: 'NOTIFICATIONS_WRITE_FAILED' },
    },
  });
  expect(await client.callTool(call)).toEqual(first);
  expect(codex.starts).toBe(0);
  expect((await service.getThread('thread-1')).notificationsMuted).toBeFalsy();
  expect(records.filter((row) => row.event === 'thread.notifications_failed')).toMatchObject([
    { threadId: 'thread-1', operationId: call.arguments.request_key },
  ]);
  expect(JSON.stringify([records, first])).not.toMatch(/private database|Private task/);
});

it('binds a single independent workspace for null, with a navigable receipt and managed messaging', async () => {
  const { client, call, codex, service, directory, session } = await setupLoops({
    withUnassigned: true,
  });
  const args = { project_id: null, prompt: 'Independent review', request_key: operationId() };
  const create = (project_id: string | null) =>
    client.callTool({
      name: 'create_session',
      arguments: { ...args, project_id },
      _meta: { threadId: session.threadId, callId: operationId() },
    });
  const starts = codex.starts;
  codex.startGate = deferred();
  const first = create(null);
  await vi.waitFor(() => expect(codex.starts).toBe(starts + 1));
  const pending = await create(null);
  expect(pending.structuredContent).toMatchObject({
    status: 'dispatching',
    project_id: null,
    stage: 'created',
  });
  const { thread_id } = pending.structuredContent as { thread_id: string };
  expect(await create('project')).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
  });
  expect(await create('@unassigned')).toMatchObject({ isError: true });
  codex.startGate.resolve(codex.threads.get(thread_id)!.turns[0]!);
  codex.startGate = undefined;
  const reply = await first;
  expect(await create(null)).toEqual(reply);
  expect(reply.structuredContent).toMatchObject({
    status: 'acknowledged',
    stage: 'submitted',
    project_id: null,
    thread_id,
    turn_id: expect.any(String),
  });
  const { url, turn_id } = reply.structuredContent as { url: string; turn_id: string };
  expect(JSON.parse(decodeURIComponent(new URL(url).hash.slice('#notification='.length)))).toEqual({
    threadId: thread_id,
    projectId: '@unassigned',
  });
  const root = join(directory, 'workspaces');
  const dirs = readdirSync(root);
  expect(dirs).toHaveLength(1);
  expect((await service.getThread(thread_id)).cwd).toBe(realpathSync(join(root, dirs[0]!)));
  expect(codex.starts).toBe(starts + 1);
  codex.complete(thread_id, turn_id);
  expect((await call('list_sessions', { project_id: null })).structuredContent).toMatchObject({
    project_id: null,
    sessions: [{ thread_id }],
  });
  expect(
    (await call('send_session_message', { target_thread_id: thread_id, message: 'Follow up' }))
      .structuredContent,
  ).toMatchObject({ status: 'delivered' });
});

it.each(['project', null])(
  'keeps partial receipts and rejects changed inputs for %s',
  async (project_id) => {
    const { client, codex } = await setup(undefined, true);
    vi.spyOn(codex, 'startTurn').mockRejectedValue(
      new AppError('REJECTED', 'Rejected prompt', 400),
    );
    const args = { project_id, prompt: 'Task', request_key: operationId() };
    const reply = await client.callTool({ name: 'create_session', arguments: args });
    expect(reply).toMatchObject({
      isError: true,
      structuredContent: {
        status: 'failed',
        project_id,
        thread_id: 'thread-1',
        stage: 'created',
        error: { code: 'REJECTED' },
      },
    });
    expect(await client.callTool({ name: 'create_session', arguments: args })).toEqual(reply);
    expect(
      await client.callTool({
        name: 'create_session',
        arguments: { ...args, prompt: 'Other task' },
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
    });
    expect(codex.creates).toBe(1);
  },
);

it('retains local Host/Origin and body protections while allowing native clients without Origin', async () => {
  const { mcp, codex } = await setup();
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  expect((await fetch(mcp.url, { method: 'POST', headers, body })).status).toBe(200);
  expect(
    (
      await fetch(mcp.url, {
        method: 'POST',
        headers: { ...headers, origin: 'https://attacker.example' },
        body,
      })
    ).status,
  ).toBe(403);
  const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(
      mcp.url,
      { method: 'POST', headers: { ...headers, host: 'attacker.example' } },
      (response) => {
        response.resume();
        response.once('end', () => resolve(response.statusCode));
      },
    );
    request.once('error', reject);
    request.end(body);
  });
  expect(hostStatus).toBe(403);
  expect(
    (
      await fetch(mcp.url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'text/plain' },
        body,
      })
    ).status,
  ).toBe(415);
  expect(
    (await fetch(mcp.url, { method: 'POST', headers, body: 'x'.repeat(512 * 1024 + 1) })).status,
  ).toBe(413);
  expect((await fetch(mcp.url)).status).toBe(405);
  expect((await fetch(mcp.url.replace('/mcp', '/api/projects'))).status).toBe(404);
  expect(codex.creates).toBe(0);
});

it('does not allow a tool to bypass compatibility confirmation or maintenance', async () => {
  const { client, codex, service } = await setup();
  codex.compatibility = 'unverified';
  expect(
    await client.callTool({
      name: 'create_session',
      arguments: { project_id: 'project', prompt: 'Task', request_key: operationId() },
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'COMPATIBILITY_CONFIRMATION_REQUIRED' } },
  });
  codex.compatibility = 'verified';
  service.setMaintenance(true);
  expect(
    await client.callTool({
      name: 'create_session',
      arguments: { project_id: 'project', prompt: 'Task', request_key: operationId() },
    }),
  ).toMatchObject({ isError: true, structuredContent: { error: { code: 'UPDATE_MAINTENANCE' } } });
  expect(codex.creates).toBe(0);
});

it('rejects calls before the gateway is bound and closes the listener idempotently', async () => {
  const mcp = await startManagedMcp({
    service: () => undefined,
    instance: { build: packageInfo, updates: {}, diagnostics: () => undefined },
    publicOrigin: 'http://127.0.0.1:8787',
  });
  cleanup.push(mcp.close);
  expect(
    (
      await fetch(mcp.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
  ).toBe(503);
  await Promise.all([mcp.close(), mcp.close()]);
  await expect(fetch(mcp.url)).rejects.toThrow();
});

it('binds the endpoint to the gateway lifecycle without exposing it on browser HTTP routes', async () => {
  const ctx = harness();
  cleanup.push(ctx.close);
  const config = parseConfig(
    {
      dataDir: join(ctx.directory, 'gateway'),
      projects: [{ id: 'project', name: 'Project', path: ctx.project }],
    },
    join(ctx.directory, 'config.json'),
  );
  const runtime = await startGateway({ ...config, port: 0 }, { codex: ctx.codex });
  cleanup.push(runtime.close);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  expect(
    (
      await fetch(runtime.mcp.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await runtime.app.request('http://127.0.0.1:8787/mcp', {
        method: 'POST',
        headers: { origin: 'http://127.0.0.1:8787', 'content-type': 'application/json' },
        body,
      })
    ).status,
  ).toBe(404);
  await runtime.close();
  await expect(fetch(runtime.mcp.url)).rejects.toThrow();
});

type ToolArguments = Record<string, string | number | boolean | null>;

async function setupLoops({
  withUnassigned = false,
  restart,
}: { withUnassigned?: boolean; restart?: ManagedRestartController } = {}) {
  const logging = captureLogger();
  const ctx = await setup(logging.logger, withUnassigned, restart);
  const client = new Client({ name: 'managed-codex-test', version: '1' });
  cleanup.push(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(ctx.mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${ctx.mcp.token}` } },
    }),
  );
  const registry = new ManagedMcpCalls();
  Object.assign(ctx.codex, { managedSessionCall: registry.match.bind(registry) });

  async function startSession(projectId: string | null = 'project') {
    const created = await ctx.service.createThread(projectId, { clientOperationId: operationId() });
    const { threadId } = created.result as { threadId: string };
    const saved = await ctx.service.startTurn(threadId, {
      clientOperationId: operationId(),
      text: 'Save thread',
    });
    ctx.codex.complete(threadId, (saved.result as { turnId: string }).turnId);
    const active = await ctx.service.startTurn(threadId, {
      clientOperationId: operationId(),
      text: 'Manage loops',
    });
    return { threadId, turnId: (active.result as { turnId: string }).turnId };
  }
  const session = await startSession();
  const other = await startSession();

  function observe(
    owner: typeof session,
    callId: string,
    tool: ManagedSessionTool,
    args: ToolArguments,
    state?: { started?: boolean; server?: string },
  ) {
    const item: ThreadItem = {
      id: callId,
      type: 'mcpToolCall',
      server: state?.server ?? ctx.mcp.name,
      tool,
      status: 'inProgress',
      arguments: args,
      environmentId: null,
      appContext: null,
      mcpAppUi: null,
      pluginId: null,
      readOnlyHint: null,
      result: null,
      error: null,
      durationMs: null,
    };
    registry.observe(ctx.mcp.name, owner.threadId, owner.turnId, item, state?.started ?? true);
  }
  function call(
    name: ManagedSessionTool,
    args: ToolArguments = {},
    owner = session,
    callId = operationId(),
  ) {
    observe(owner, callId, name, args);
    return client.callTool({ name, arguments: args, _meta: { threadId: owner.threadId, callId } });
  }
  return {
    ...ctx,
    session,
    other,
    startSession,
    managed: client,
    registry,
    observe,
    call,
    records: logging.records,
  };
}

function mutationReceipt(reply: Awaited<ReturnType<Client['callTool']>>) {
  const body = reply.structuredContent as {
    status: string;
    request_key: string;
    operation_id: string;
    loop: SessionLoop;
  };
  expect(body?.status).toBe('acknowledged');
  return body;
}

it('takes restart identity from a live managed call and rejects forged selectors', async () => {
  const scheduleManaged = vi.fn<ManagedRestartController['scheduleManaged']>(
    async (id, _threadId, capture) => ({
      run: { id, phase: 'waiting', createdAt: Date.now() },
      source: capture(),
    }),
  );
  const { client, managed, codex, observe, session, other } = await setupLoops({
    restart: { scheduleManaged },
  });
  Object.assign(codex, {
    captureToolTurnSettings: () => ({ model: 'test-model', approvalPolicy: 'on-request' }),
  });
  expect((await managed.listTools()).tools.map((tool) => tool.name)).toContain('schedule_restart');
  expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain(
    'schedule_restart',
  );
  const callId = operationId();
  const args = {};
  const params = {
    name: 'schedule_restart',
    arguments: args,
    _meta: { threadId: session.threadId, callId },
  };
  observe(session, callId, 'schedule_restart', args);
  expect(await client.callTool(params)).toMatchObject({ isError: true });
  expect(
    await managed.callTool({ ...params, arguments: { thread_id: other.threadId } }),
  ).toMatchObject({ isError: true });
  expect(await managed.callTool({ ...params, _meta: { ...other, callId } })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(scheduleManaged).not.toHaveBeenCalled();

  const reply = await managed.callTool({
    ...params,
    _meta: { ...session, turnId: other.turnId, callId },
  });
  expect(reply.structuredContent).toMatchObject({
    status: 'scheduled',
    thread_id: session.threadId,
    source_turn_id: session.turnId,
  });
  expect(await managed.callTool(params)).toEqual(reply);
  expect(scheduleManaged.mock.calls[0]?.[0]).toBe(scheduleManaged.mock.calls[1]?.[0]);
});

it('exposes loop tools only to the owned transport and verifies a live turn, server, tool and arguments', async () => {
  const { client, managed, mcp, observe, session, other, service, codex, records } =
    await setupLoops();
  expect((await managed.listTools()).tools.map((tool) => tool.name)).toEqual([
    'list_projects',
    'create_session',
    'get_instance_info',
    'list_sessions',
    'send_session_message',
    'notify_user',
    'archive_session',
    'unarchive_session',
    'reload_mcp_config',
    'list_loops',
    'create_loop',
    'update_loop',
  ]);
  const args = { prompt: 'Confidential loop prompt', interval_minutes: 60 };
  const callId = operationId();
  const params = {
    name: 'create_loop',
    arguments: args,
    _meta: { threadId: session.threadId, callId },
  };
  observe(session, callId, 'create_loop', args, { server: 'unrelated' });
  const forbidden = {
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  };
  expect(await managed.callTool(params)).toMatchObject(forbidden);
  observe(session, callId, 'create_loop', args);
  expect(await client.callTool(params)).toMatchObject({ isError: true });
  const mismatches = await Promise.all([
    managed.callTool({ ...params, _meta: { threadId: other.threadId, callId } }),
    managed.callTool({ ...params, arguments: { ...args, interval_minutes: 5 } }),
    managed.callTool({ ...params, name: 'list_loops', arguments: {} }),
  ]);
  for (const mismatch of mismatches) expect(mismatch).toMatchObject(forbidden);
  expect(await service.listSessionLoops(session.threadId)).toEqual([]);
  expect(await service.listSessionLoops(other.threadId)).toEqual([]);

  const receipt = await managed.callTool(params);
  expect(receipt).toMatchObject({
    structuredContent: {
      status: 'acknowledged',
      loop: { threadId: session.threadId, intervalMs: 3_600_000 },
    },
  });
  expect(await managed.callTool(params)).toEqual(receipt);
  const operationIdFromTool = mutationReceipt(receipt).operation_id;
  expect(service.getOperation(operationIdFromTool)).toMatchObject({ kind: 'loop.create.mcp' });
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'operation.acknowledged',
      kind: 'loop.create.mcp',
      threadId: session.threadId,
      turnId: session.turnId,
      operationId: operationIdFromTool,
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp.loop_context_rejected',
      errorCode: 'MCP_SESSION_REQUIRED',
    }),
  );
  expect(JSON.stringify(records)).not.toContain(args.prompt);
  expect(JSON.stringify(records)).not.toContain(mcp.token);

  observe(session, callId, 'create_loop', args, { started: false });
  expect(await managed.callTool(params)).toMatchObject(forbidden);
  observe(session, callId, 'create_loop', args);
  codex.complete(session.threadId, session.turnId);
  expect(await managed.callTool(params)).toMatchObject(forbidden);
  expect(await service.listSessionLoops(session.threadId)).toHaveLength(1);
});

it('shares version checks and persisted loop state with the browser and keeps the current turn running', async () => {
  const { call, service, session, other, codex, store, projects } = await setupLoops();
  const created = await call('create_loop', { prompt: 'Check CI', interval_minutes: 5 });
  const loop = mutationReceipt(created).loop;
  expect((await call('list_loops')).structuredContent).toEqual({ loops: [loop] });
  expect((await call('list_loops', {}, other)).structuredContent).toEqual({ loops: [] });
  const change = {
    loop_id: loop.id,
    version: loop.version,
    action: 'set_interval',
    interval_minutes: 10,
  };
  expect(await call('update_loop', change, other)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'LOOP_NOT_FOUND' } },
  });
  const updated = await call('update_loop', change);
  expect(updated.structuredContent).toMatchObject({
    status: 'acknowledged',
    loop: { intervalMs: 600_000, version: 1 },
  });
  const retryKey = mutationReceipt(updated).request_key;
  expect(await call('update_loop', { ...change, request_key: retryKey })).toEqual(updated);
  expect(
    await call('update_loop', { ...change, interval_minutes: 11, request_key: retryKey }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
  });
  expect(service.getOperation(mutationReceipt(updated).operation_id)).toMatchObject({
    kind: 'loop.control.mcp',
  });
  expect(
    await call('update_loop', {
      loop_id: loop.id,
      version: 1,
      action: 'pause',
      interval_minutes: 2,
    }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'VALIDATION_ERROR' } },
  });

  // A browser cancellation races the session's change at the same optimistic version.
  const racingUpdate = { ...change, interval_minutes: 15, version: 1, request_key: operationId() };
  const [browser, agent] = await Promise.allSettled([
    service.controlSessionLoop(session.threadId, loop.id, {
      clientOperationId: operationId(),
      version: 1,
      action: 'cancel',
    }),
    call('update_loop', racingUpdate),
  ]);
  expect(browser).toMatchObject({
    status: 'fulfilled',
    value: { status: 'acknowledged', result: { status: 'cancelled' } },
  });
  expect(agent).toMatchObject({
    status: 'fulfilled',
    value: {
      isError: true,
      structuredContent: { status: 'failed', error: { code: 'LOOP_CONFLICT' } },
    },
  });
  expect(await call('update_loop', racingUpdate)).toEqual(
    agent.status === 'fulfilled' && agent.value,
  );
  expect(codex.threads.get(session.threadId)?.turns.at(-1)?.status).toBe('running');

  const otherLoop = mutationReceipt(
    await call('create_loop', { prompt: 'Check when appropriate' }),
  ).loop;
  expect(
    (await call('update_loop', { loop_id: otherLoop.id, version: 0, action: 'pause' }))
      .structuredContent,
  ).toMatchObject({ loop: { status: 'paused', nextRunAt: null } });
  const rescheduled = mutationReceipt(
    await call('update_loop', {
      loop_id: otherLoop.id,
      version: 1,
      action: 'set_interval',
      interval_minutes: 30,
    }),
  ).loop;
  expect(rescheduled).toMatchObject({ status: 'paused', intervalMs: null });
  const resumed = mutationReceipt(
    await call('update_loop', {
      loop_id: otherLoop.id,
      version: 2,
      action: 'resume',
    }),
  ).loop;
  expect(resumed).toMatchObject({ status: 'active', nextRunAt: rescheduled.nextRunAt });

  await service.shutdown();
  const restarted = new GatewayService({ store, projects, codex });
  try {
    expect(await restarted.listSessionLoops(session.threadId)).toEqual([
      expect.objectContaining({ id: loop.id, status: 'cancelled', intervalMs: 600_000 }),
      resumed,
    ]);
    expect(restarted.getOperation(mutationReceipt(updated).operation_id)).toMatchObject({
      kind: 'loop.control.mcp',
      status: 'acknowledged',
    } satisfies Partial<Operation>);
  } finally {
    await restarted.shutdown();
  }
});

it('archives through MCP, discovers the saved target, and restores it without acquiring a writer', async () => {
  const { call, codex, service, session, other, records } = await setupLoops();
  codex.complete(other.threadId, other.turnId);
  const events: ServerMessage[] = [];
  service.subscribeOverview((event) => events.push(event));
  const args = { target_thread_id: other.threadId };
  const archive = await call('archive_session', args);
  expect(archive).toMatchObject({
    structuredContent: {
      action: 'archive',
      status: 'acknowledged',
      archived: true,
      target_thread_id: other.threadId,
    },
  });
  const archivedReceipt = archive.structuredContent as {
    operation_id: string;
    request_key: string;
  };
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'operation.acknowledged',
      kind: 'thread.archive',
      sourceThreadId: session.threadId,
      turnId: session.turnId,
      operationId: archivedReceipt.operation_id,
    }),
  );
  expect((await call('list_sessions', { archived: true })).structuredContent).toMatchObject({
    sessions: [{ thread_id: other.threadId, archived: true }],
  });
  expect(
    await call('send_session_message', { ...args, message: 'Send only after unarchive' }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'THREAD_ARCHIVED' } },
  });
  expect(
    await call('unarchive_session', { ...args, request_key: archivedReceipt.request_key }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
  });
  expect(await call('unarchive_session', args)).toMatchObject({
    structuredContent: {
      action: 'unarchive',
      status: 'acknowledged',
      archived: false,
      target_thread_id: other.threadId,
    },
  });
  expect(
    await call('archive_session', { ...args, request_key: archivedReceipt.request_key }),
  ).toEqual(archive);
  expect(codex.archives).toBe(1);
  expect(codex.unarchives).toBe(1);
  expect(codex.starts).toBe(4);
  expect(codex.resumes).toBe(0);
  expect((await service.listThreadSummaries('project')).data).toContainEqual(
    expect.objectContaining({ id: other.threadId, archived: false, managed: false }),
  );
  expect(
    events.filter((event) => event.type === 'event' && event.kind === 'threadSummary'),
  ).toMatchObject([
    { payload: { id: other.threadId, archived: true } },
    { payload: { id: other.threadId, archived: false } },
  ]);
});

it('requires a trusted caller and respects workspace, execution, approval and loop guards', async () => {
  const {
    call,
    observe,
    client,
    managed,
    codex,
    directory,
    session,
    other,
    startSession,
    records,
  } = await setupLoops();
  const args = { target_thread_id: other.threadId };
  const callId = operationId();
  const params = {
    name: 'archive_session',
    arguments: args,
    _meta: { threadId: session.threadId, callId },
  };
  observe(session, callId, 'unarchive_session', args);
  expect(await client.callTool(params)).toMatchObject({ isError: true });
  expect(await managed.callTool(params)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp.session_archive_failed',
      errorCode: 'MCP_SESSION_REQUIRED',
      kind: 'archive_session',
    }),
  );
  expect(
    await call('archive_session', { ...args, target_thread_id: session.threadId }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'SAME_SESSION' } },
  });
  const outsideRoot = join(directory, 'outside-registered-projects');
  mkdirSync(outsideRoot);
  const outside = await codex.createThread(outsideRoot);
  expect(await call('unarchive_session', { target_thread_id: outside.id })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'PROJECT_OWNERSHIP' } },
  });
  expect(await call('archive_session', args)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'THREAD_BUSY' } },
  });
  expect(
    await call('create_loop', { prompt: 'Keep checking', interval_minutes: 60 }, other),
  ).toMatchObject({
    structuredContent: { status: 'acknowledged' },
  });
  codex.complete(other.threadId, other.turnId);
  expect(await call('archive_session', args)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'THREAD_ACTIVE_LOOPS' } },
  });
  const approvalTarget = await startSession();
  codex.complete(approvalTarget.threadId, approvalTarget.turnId);
  codex.emit({
    type: 'action',
    action: {
      actionId: 'pending-approval',
      codexEpoch: codex.epoch,
      rpcId: 1,
      kind: 'command',
      threadId: approvalTarget.threadId,
      status: 'pending',
      title: 'Private approval',
      options: [],
    },
  });
  expect(
    await call('archive_session', { target_thread_id: approvalTarget.threadId }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'THREAD_BUSY' } },
  });
  expect(codex.archives).toBe(0);
  expect(codex.unarchives).toBe(0);
  expect(codex.interrupts).toBe(0);
  expect(JSON.stringify(records)).not.toContain('Private approval');
});

it('rejects an archive whose trusted call ends during the target check', async () => {
  const { call, codex, session, other } = await setupLoops();
  codex.complete(other.threadId, other.turnId);
  const metadata = await codex.readThreadMetadata(other.threadId);
  const checking = deferred<typeof metadata>();
  const read = vi.spyOn(codex, 'readThreadMetadata').mockReturnValueOnce(checking.promise);
  const pending = call('archive_session', { target_thread_id: other.threadId });
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith(other.threadId));
  codex.complete(session.threadId, session.turnId);
  checking.resolve(metadata);
  expect(await pending).toMatchObject({
    isError: true,
    structuredContent: { status: 'failed', error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(codex.archives).toBe(0);
});

it('shares the Web lifecycle lock and replays a pending or lost native receipt without redispatching', async () => {
  const { call, codex, service, other } = await setupLoops();
  codex.complete(other.threadId, other.turnId);
  const args = { target_thread_id: other.threadId, request_key: operationId() };
  const archiveOriginal = codex.archiveThread.bind(codex);
  const gate = deferred<void>();
  const write = vi.spyOn(codex, 'archiveThread').mockImplementation(async (id) => {
    await gate.promise;
    await archiveOriginal(id);
    throw new CodexError('CODEX_TIMEOUT', 'private lost reply', true);
  });
  const pending = call('archive_session', args);
  try {
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(await call('archive_session', args)).toMatchObject({
      structuredContent: { status: 'dispatching', request_key: args.request_key },
    });
    await expect(
      service.setThreadArchived(other.threadId, {
        clientOperationId: operationId(),
        archived: false,
      }),
    ).rejects.toMatchObject({ code: 'THREAD_BUSY' });
    expect(
      await call('send_session_message', { target_thread_id: other.threadId, message: 'Race' }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'THREAD_BUSY' } },
    });
  } finally {
    gate.resolve();
  }
  const unknown = await pending;
  expect(unknown).toMatchObject({
    isError: true,
    structuredContent: { status: 'unknown', error: { code: 'RESULT_UNKNOWN' } },
  });
  expect(unknown.structuredContent).not.toHaveProperty('archived');
  expect(await call('archive_session', args)).toEqual(unknown);
  expect((await call('list_sessions', { archived: true })).structuredContent).toMatchObject({
    sessions: [{ thread_id: other.threadId, archived: true }],
  });
  expect(write).toHaveBeenCalledTimes(1);
});

it('delivers to an idle session, queues a reply into the active turn, and restores attribution from durable identity', async () => {
  const { call, codex, service, session, other, store, projects } = await setupLoops();
  codex.complete(other.threadId, other.turnId);
  const message = '  Progress?\nSource: a label embedded in the body  ';
  const send = {
    target_thread_id: other.threadId,
    message,
    request_key: operationId(),
  };
  const outgoingCallId = operationId();
  const rememberCall = (owner: typeof session, id: string) => {
    const item = { id, type: 'mcpToolCall', status: 'completed' };
    const rawTurn = codex.threads
      .get(owner.threadId)!
      .turns.find((turn) => turn.id === owner.turnId)!;
    rawTurn.items.push(item);
    codex.emit({ type: 'item', threadId: owner.threadId, turnId: owner.turnId, item });
  };
  const identity = (threadId: string, turnId: string, clientId: string, text: string) => {
    const item = { id: operationId(), clientId, type: 'userMessage', text };
    codex.threads
      .get(threadId)!
      .turns.find((turn) => turn.id === turnId)!
      .items.push(item);
    codex.emit({ type: 'item', threadId, turnId, item });
  };

  const sent = await call('send_session_message', send, session, outgoingCallId);
  expect(sent.structuredContent).toMatchObject({
    status: 'delivered',
    target_thread_id: other.threadId,
  });
  expect(await call('send_session_message', send)).toEqual(sent);
  expect(
    (await call('send_session_message', { ...send, message: 'different' })).structuredContent,
  ).toMatchObject({ error: { code: 'OPERATION_CONFLICT' } });
  const targetTurnId = (sent.structuredContent as { turn_id: string }).turn_id;
  const target = { ...other, turnId: targetTurnId };
  rememberCall(session, outgoingCallId);
  const actualInput = codex.threads.get(other.threadId)!.turns.at(-1)!.items[0]!.text!;
  expect(actualInput).toContain('Agent message');
  expect(JSON.parse(actualInput.split('\n').at(-1)!)).toEqual({
    source_thread_id: session.threadId,
    message,
  });

  const response = {
    target_thread_id: session.threadId,
    message: 'Ready',
    request_key: operationId(),
  };
  const replyCallId = operationId();
  const steer = vi.spyOn(codex, 'steerTurn');
  const reply = await call('send_session_message', response, target, replyCallId);
  expect(reply.structuredContent).toMatchObject({ status: 'queued', turn_id: session.turnId });
  expect(await call('send_session_message', response, target)).toEqual(reply);
  expect(steer).toHaveBeenCalledTimes(1);
  expect(codex.starts).toBe(5);
  const [threadId, turnId, text] = steer.mock.calls[0]!;
  const replyId = (reply.structuredContent as { operation_id: string }).operation_id;
  rememberCall(target, replyCallId);
  expect((await service.getThread(threadId)).pendingMessages).toEqual([
    expect.objectContaining({ id: replyId, turnId, kind: 'steer', status: 'submitted' }),
  ]);
  identity(threadId, turnId, operationId(), text);
  identity(threadId, turnId, replyId, text);
  expect((await call('send_session_message', response, target)).structuredContent).toMatchObject({
    status: 'delivered',
  });
  codex.complete(session.threadId, session.turnId);
  codex.complete(target.threadId, target.turnId);

  await service.shutdown();
  const restarted = new GatewayService({ store, projects, codex });
  cleanup.push(() => restarted.shutdown());
  await codex.start();
  const sourceAfterRestart = await restarted.getThread(session.threadId);
  const aItems = sourceAfterRestart.turns.flatMap((entry) => entry.items);
  expect(aItems.filter((item) => item.sessionMessage)).toMatchObject([
    {
      text: message,
      sessionMessage: { kind: 'agent', direction: 'outgoing', targetThreadId: target.threadId },
    },
    {
      text: 'Ready',
      sessionMessage: { kind: 'agent', direction: 'incoming', sourceThreadId: target.threadId },
    },
  ]);
  expect(aItems.some((item) => item.text === text && !item.sessionMessage)).toBe(true);
  expect(sourceAfterRestart.pendingMessages).toBeUndefined();
  const b = await restarted.getThread(target.threadId);
  expect(b.turns.at(-1)?.items).toMatchObject([
    { text: message, sessionMessage: { direction: 'incoming', sourceThreadId: session.threadId } },
    { text: 'Ready', sessionMessage: { direction: 'outgoing', targetThreadId: session.threadId } },
  ]);
});

it('rejects unauthorized identities and targets and reconciles a lost receipt without another dispatch', async () => {
  const { call, observe, managed, client, codex, service, session, other } = await setupLoops();
  const send = {
    target_thread_id: other.threadId,
    message: 'Work update',
    request_key: operationId(),
  };
  const itemId = operationId();
  const params = {
    name: 'send_session_message',
    arguments: send,
    _meta: { threadId: other.threadId, callId: itemId },
  };
  observe(session, itemId, 'send_session_message', send);
  expect(await managed.callTool(params)).toMatchObject({
    isError: true,
    structuredContent: { status: 'failed', error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(await client.callTool(params)).toMatchObject({ isError: true });
  expect(
    await call('send_session_message', { ...send, source_thread_id: other.threadId }),
  ).toMatchObject({ isError: true });
  expect(
    (
      await call('send_session_message', {
        ...send,
        target_thread_id: session.threadId,
        request_key: operationId(),
      })
    ).structuredContent,
  ).toMatchObject({ status: 'failed', error: { code: 'SAME_SESSION' } });

  const outside = await codex.createThread('/outside-registered-projects');
  expect(
    (
      await call('send_session_message', {
        ...send,
        target_thread_id: outside.id,
        request_key: operationId(),
      })
    ).structuredContent,
  ).toMatchObject({ status: 'failed' });
  codex.complete(other.threadId, other.turnId);
  await codex.archiveThread(other.threadId);
  expect((await call('send_session_message', send)).structuredContent).toMatchObject({
    status: 'failed',
    error: { code: 'THREAD_ARCHIVED' },
  });
  await codex.unarchiveThread(other.threadId);
  const resume = vi
    .spyOn(codex, 'resumeThread')
    .mockRejectedValueOnce(new AppError('THREAD_IN_USE', 'External writer', 409));
  const inUse = { ...send, request_key: operationId() };
  expect((await call('send_session_message', inUse)).structuredContent).toMatchObject({
    status: 'failed',
    error: { code: 'THREAD_IN_USE' },
  });
  expect(resume).toHaveBeenCalledTimes(1);
  const managedAgain = await service.resumeThread(other.threadId, {
    clientOperationId: operationId(),
  });
  expect(managedAgain.status).toBe('acknowledged');

  const start = vi.spyOn(codex, 'startTurn').mockRejectedValueOnce(new Error('Lost receipt'));
  const unknown = { ...send, request_key: operationId() };
  const reply = await call('send_session_message', unknown);
  expect(reply.structuredContent).toMatchObject({
    status: 'unknown',
    error: { code: 'RESULT_UNKNOWN' },
  });
  expect(await call('send_session_message', unknown)).toEqual(reply);
  const operationIdFromTool = (reply.structuredContent as { operation_id: string }).operation_id;
  const upstream = codex.threads.get(other.threadId)!;
  upstream.turns.push({
    id: 'recovered-turn',
    threadId: other.threadId,
    status: 'completed',
    items: [
      {
        id: 'native-input',
        type: 'userMessage',
        clientId: operationIdFromTool,
        text: 'wire input',
      },
    ],
  });
  expect((await call('send_session_message', unknown)).structuredContent).toMatchObject({
    status: 'delivered',
    turn_id: 'recovered-turn',
  });
  expect(start).toHaveBeenCalledTimes(1);
});

it('discovers unarchived peers in the calling workspace by default and supports explicit scope and archive filters', async () => {
  const { call, codex, directory, managed, other, projects, service, session, startSession } =
    await setupLoops({ withUnassigned: true });
  const { tools } = await managed.listTools();
  expect(tools.find((tool) => tool.name === 'list_sessions')?.annotations?.readOnlyHint).toBe(true);

  await codex.renameThread(other.threadId, 'Release checklist');
  await service.createThread('project', { clientOperationId: operationId() });
  const archived = await startSession();
  codex.complete(archived.threadId, archived.turnId);
  await codex.renameThread(archived.threadId, 'Release checklist from last week');
  await service.setThreadArchived(archived.threadId, {
    clientOperationId: operationId(),
    archived: true,
  });

  const outsidePath = join(directory, 'other-project');
  mkdirSync(outsidePath);
  const project = projects.add({ name: 'Other project', path: outsidePath });
  const outside = await startSession(project.id);
  const unassigned = await startSession(null);
  const unassignedPeer = await startSession(null);

  expect((await call('list_sessions')).structuredContent).toEqual({
    project_id: 'project',
    sessions: [
      { thread_id: other.threadId, title: 'Release checklist', status: 'running', archived: false },
    ],
    next_cursor: null,
  });
  expect((await call('list_sessions', { query: '  RELEASE  ' })).structuredContent).toMatchObject({
    sessions: [{ thread_id: other.threadId }],
  });
  expect((await call('list_sessions', { query: 'unmatched' })).structuredContent).toMatchObject({
    sessions: [],
  });
  expect(
    (await call('list_sessions', { archived: true, query: 'release' })).structuredContent,
  ).toMatchObject({ sessions: [{ thread_id: archived.threadId, archived: true }] });
  expect((await call('list_sessions', { project_id: project.id })).structuredContent).toMatchObject(
    { project_id: project.id, sessions: [{ thread_id: outside.threadId }] },
  );
  expect((await call('list_sessions', {}, unassigned)).structuredContent).toMatchObject({
    project_id: null,
    sessions: [{ thread_id: unassignedPeer.threadId }],
  });
  expect((await call('list_sessions', { project_id: null })).structuredContent).toMatchObject({
    project_id: null,
    sessions: expect.arrayContaining([
      expect.objectContaining({ thread_id: unassigned.threadId }),
      expect.objectContaining({ thread_id: unassignedPeer.threadId }),
    ]),
  });
  expect(
    (await call('list_sessions', { project_id: 'missing' }, session)).structuredContent,
  ).toMatchObject({ error: { code: 'PROJECT_NOT_FOUND' } });
});

it('validates a live discovery caller and forwards native search and pagination within its scope', async () => {
  const { call, client, codex, managed, observe, other, projects, records, session } =
    await setupLoops();
  const args = { query: 'Release checklist' };
  const callId = operationId();
  const params = {
    name: 'list_sessions',
    arguments: args,
    _meta: { threadId: session.threadId, callId },
  };
  observe(session, callId, 'list_sessions', args);
  expect(await client.callTool(params)).toMatchObject({ isError: true });
  expect(
    await managed.callTool({ ...params, _meta: { threadId: other.threadId, callId } }),
  ).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });

  const root = projects.get('project').canonicalRoot;
  const list = vi
    .spyOn(codex, 'listThreads')
    .mockResolvedValueOnce({ data: [], nextCursor: 'native-next-page' })
    .mockResolvedValueOnce({ data: [], nextCursor: null });
  expect((await managed.callTool(params)).structuredContent).toMatchObject({
    sessions: [],
    next_cursor: 'native-next-page',
  });
  expect(
    (await call('list_sessions', { ...args, cursor: 'native-next-page' })).structuredContent,
  ).toMatchObject({ sessions: [], next_cursor: null });
  expect(list).toHaveBeenNthCalledWith(1, root, undefined, false, args.query);
  expect(list).toHaveBeenNthCalledWith(2, root, 'native-next-page', false, args.query);
  expect(JSON.stringify(records)).not.toContain(args.query);
});

it('publishes one live agent notification per request key and keeps the managed turn active', async () => {
  const { call, client, managed, observe, records, service, session, other, store, startSession } =
    await setupLoops({ withUnassigned: true });
  const notices: ServerMessage[] = [];
  const stop = service.subscribeOverview((event) => {
    if (event.type === 'event' && event.kind === 'agentNotification') notices.push(event);
  });
  const args = {
    title: 'Health check failed',
    message: 'Private monitor detail',
    request_key: operationId(),
  };
  const request = (threadId: string, callId: string) => ({
    name: 'notify_user',
    arguments: args,
    _meta: { threadId, callId },
  });
  const callId = operationId();
  observe(session, callId, 'notify_user', args);
  expect(await managed.callTool(request(other.threadId, callId))).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(await client.callTool(request(session.threadId, callId))).toMatchObject({ isError: true });
  expect(await call('notify_user', { ...args, destination: 'https://example.com' })).toMatchObject({
    isError: true,
  });
  expect(notices).toHaveLength(0);
  const [first, retry] = await Promise.all([call('notify_user', args), call('notify_user', args)]);
  expect(first).toMatchObject({
    structuredContent: {
      status: 'received',
      browser_display: 'unconfirmed',
      request_key: args.request_key,
      source_project_id: 'project',
      source_thread_id: session.threadId,
      source_turn_id: session.turnId,
    },
  });
  expect(retry).toEqual(first);
  expect(await call('notify_user', { ...args, message: 'Changed' })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
  });
  const second = await call('notify_user', {
    title: 'Another failure',
    message: 'Still monitoring',
  });
  expect(second.structuredContent).toMatchObject({
    status: 'received',
    source_turn_id: session.turnId,
  });
  const firstId = (first.structuredContent as { notification_id: string }).notification_id;
  const secondId = (second.structuredContent as { notification_id: string }).notification_id;
  expect(notices).toMatchObject([
    {
      threadId: session.threadId,
      payload: {
        id: firstId,
        projectId: 'project',
        projectName: '测试项目',
        title: args.title,
        message: args.message,
      },
    },
    { payload: { id: secondId, title: 'Another failure' } },
  ]);
  expect(firstId).toEqual(expect.any(String));
  expect(secondId).toEqual(expect.any(String));
  expect(firstId).not.toBe(secondId);
  expect(store.activeForThread(session.threadId)).toMatchObject({
    state: 'active',
    turnId: session.turnId,
  });
  expect(records.filter((entry) => entry.event === 'agent_notification.received')).toHaveLength(2);
  expect(JSON.stringify(records)).not.toContain(args.message);
  stop();

  const afterReconnect: ServerMessage[] = [];
  service.subscribeOverview((event) => afterReconnect.push(event));
  expect(await call('notify_user', args)).toEqual(first);
  expect(afterReconnect).toEqual([]);

  const unassigned = await startSession(null);
  service.setThreadNotifications(unassigned.threadId, false);
  expect(await call('notify_user', args, unassigned)).toMatchObject({
    structuredContent: { source_project_id: null, source_thread_id: unassigned.threadId },
  });
  expect(afterReconnect.at(-1)).toMatchObject({
    kind: 'agentNotification',
    payload: { projectId: null, projectName: null },
  });
});

it('anchors same-text notifications to their first acknowledged calls across history reads', async () => {
  const { call, codex, service, session, other, store } = await setupLoops();
  const notices: ServerMessage[] = [];
  const stop = service.subscribeOverview((event) => {
    if (event.type === 'event' && event.kind === 'agentNotification') notices.push(event);
  });
  const text = { title: 'Deploy', message: 'Private staging result' };
  const keyed = { ...text, request_key: operationId() };
  const first = operationId(),
    replay = operationId(),
    second = operationId();
  const receipt = await call('notify_user', keyed, session, first);
  expect(await call('notify_user', keyed, session, replay)).toEqual(receipt);
  const next = await call('notify_user', text, session, second);
  const ids = [receipt, next].map(
    (reply) => (reply.structuredContent as { notification_id: string }).notification_id,
  );
  expect(ids[0]).not.toBe(ids[1]);
  expect(notices).toMatchObject([
    { payload: { ...session, itemId: first, id: ids[0] } },
    { payload: { ...session, itemId: second, id: ids[1] } },
  ]);
  const raw = codex.threads.get(session.threadId)!.turns.at(-1)!;
  const items = [first, replay, second].map((id) => ({
    type: 'mcpToolCall',
    id,
    status: 'completed',
    outputDeferred: true,
    details: { tool: 'notify_user', arguments: id === second ? text : keyed, result: null },
  }));
  for (const item of items) {
    raw.items.push(item);
    codex.emit({ type: 'item', ...session, item });
  }
  const expected = ids.map((id) => ({ ...text, id }));
  const alerts = (turns: (typeof raw)[]) =>
    turns.flatMap((turn) => turn.items.flatMap((item) => item.agentNotification ?? []));
  expect(alerts((await service.getThread(session.threadId)).turns)).toEqual(expected);
  const read = (threadId: string, turn: typeof raw) =>
    alerts(withAgentNotifications(store.database, threadId, [turn]));
  expect(read(session.threadId, raw)).toEqual(expected);
  expect(read(other.threadId, raw)).toEqual([]);
  expect(read(session.threadId, { ...raw, id: other.turnId })).toEqual([]);
  expect(read(session.threadId, { ...raw, items: [items[1]!] })).toEqual([]);
  for (const args of [{ ...keyed, title: 'Forged' }, { ...keyed, message: '' }, null]) {
    const item = {
      ...items[0]!,
      details: { tool: 'notify_user', arguments: args, result: receipt.structuredContent },
    };
    expect(read(session.threadId, { ...raw, items: [item] })).toEqual([]);
  }
  expect(alerts([raw])).toEqual([]);
  expect(JSON.stringify(store.get(ids[0]!))).not.toContain(text.message);
  expect(notices).toHaveLength(2);
  stop();
});

it('leaves legacy notification receipts without an item identity as ordinary tool calls', async () => {
  const { session, store, codex, call } = await setupLoops();
  const args = { title: 'Old', message: 'Notice', request_key: operationId() };
  const itemId = operationId();
  const id = hashedOperationKey('covro.agent.notification', session.threadId, args.request_key);
  store.accept(
    id,
    'agent.notification',
    session.threadId,
    { title: args.title, message: args.message },
    { projectId: 'project', result: { ...session, projectId: 'project' } },
  );
  const receipt = await call('notify_user', args, session, itemId);
  expect(receipt.structuredContent).toMatchObject({ notification_id: id });
  const old = codex.threads.get(session.threadId)!.turns.at(-1)!;
  const page = [
    {
      ...old,
      items: [
        {
          type: 'mcpToolCall',
          id: itemId,
          details: { tool: 'notify_user', arguments: args, result: receipt.structuredContent },
        },
      ],
    },
  ];
  expect(withAgentNotifications(store.database, session.threadId, page)).toBe(page);
});

it('requires an authenticated, live reload_mcp_config call and accepts no selectors or overrides', async () => {
  const { client, managed, mcp, codex, other, session, observe, service, records } =
    await setupLoops();
  const name = 'reload_mcp_config';
  const callId = operationId();
  const request = { name, _meta: { threadId: session.threadId, callId } };
  const verify = vi.fn(async () => ({ status: 'unverified', servers: [] }));
  const reload = vi.fn(async () => ({ verify, close: vi.fn() }));
  Object.assign(codex, { reloadMcpConfig: reload });
  observe(session, callId, name, {});
  expect((await managed.listTools()).tools.find((t) => t.name === name)).toMatchObject({
    inputSchema: { properties: {}, additionalProperties: false },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  });
  expect((await client.listTools()).tools.map((t) => t.name)).not.toContain(name);
  expect(await client.callTool(request)).toMatchObject({ isError: true });
  for (const field of [
    'threadId',
    'project_id',
    'server',
    'command',
    'path',
    'env',
    'request_key',
    'private-key',
  ]) {
    const result = await managed.callTool({ ...request, arguments: { [field]: 'private-value' } });
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).not.toMatch(/private-value|private-key/);
  }
  for (const forbidden of await Promise.all([
    managed.callTool({ name }),
    managed.callTool({ ...request, _meta: { threadId: other.threadId, callId } }),
    managed.callTool({ ...request, _meta: { threadId: session.threadId, callId: operationId() } }),
    callWrongServer(),
    callWithDifferentInput(),
  ]))
    expect(forbidden).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
    });
  function callWrongServer() {
    const id = operationId();
    observe(session, id, name, {}, { server: 'wrong' });
    return managed.callTool({ name, _meta: { threadId: session.threadId, callId: id } });
  }
  function callWithDifferentInput() {
    const id = operationId();
    observe(session, id, name, { path: 'private-value' });
    return managed.callTool({ name, _meta: { threadId: session.threadId, callId: id } });
  }
  service.setMaintenance(true, 'backup');
  expect(await managed.callTool(request)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'BACKUP_MAINTENANCE' } },
  });
  service.setMaintenance(false, 'backup');
  codex.compatibility = 'unverified';
  expect(await managed.callTool(request)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'COMPATIBILITY_CONFIRMATION_REQUIRED' } },
  });
  expect(reload).not.toHaveBeenCalled();
  codex.compatibility = 'verified';
  const reply = await managed.callTool({
    ...request,
    _meta: { ...request._meta, turnId: other.turnId },
  });
  expect(reply.structuredContent).toEqual({ status: 'unverified', servers: [] });
  expect(reply.isError).toBeFalsy();
  expect(verify).toHaveBeenCalledWith(session.threadId);
  expect(reload).toHaveBeenCalledOnce();
  expect(JSON.stringify(records)).not.toContain(mcp.token);
  expect(JSON.stringify(records)).not.toContain('private-value');
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp_reload.completed',
      threadId: session.threadId,
      turnId: session.turnId,
      codexEpoch: codex.epoch,
      requestId: expect.any(String),
      operationId: expect.any(String),
      outcome: 'unverified',
    }),
  );
});

it('shares reload_mcp_config with Web and a second active session while preserving each receipt', async () => {
  const { call, session, other, service, codex, records } = await setupLoops();
  const connected = { status: 'reloaded', servers: [{ name: 'docs', status: 'connected' }] };
  const partial = { status: 'partial', servers: [{ name: 'browser', status: 'failed' }] };
  const gate = deferred<void>();
  const verify = vi.fn(async (threadId: string) =>
    threadId === session.threadId ? connected : partial,
  );
  const close = vi.fn();
  const reload = vi.fn(async () => {
    await gate.promise;
    return { verify, close };
  });
  Object.assign(codex, { reloadMcpConfig: reload });
  const first = call('reload_mcp_config');
  const second = call('reload_mcp_config', {}, other);
  await vi.waitFor(() => expect(records.some((r) => r.event === 'mcp_reload.joined')).toBe(true));
  const web = service.reloadMcpConfig({ threadId: other.threadId });
  gate.resolve();
  const a = await first,
    b = await second;
  expect(a.structuredContent).toEqual(connected);
  expect(b.structuredContent).toEqual(partial);
  expect(b.isError).toBeFalsy();
  expect(b.content).toEqual([{ type: 'text', text: JSON.stringify(partial) }]);
  expect(await web).toEqual(partial);
  expect(reload).toHaveBeenCalledOnce();
  expect(verify).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledOnce();
  expect(codex.stops + codex.interrupts).toBe(0);
  expect(JSON.stringify(records)).not.toContain('browser');
});

it('never repeats reload_mcp_config on timeout or exposes raw failures or expired caller results', async () => {
  const { codex, call, session, observe, records } = await setupLoops();
  const pending = deferred<void>();
  const verify = vi.fn(async () => {
    await pending.promise;
    return { status: 'reloaded', servers: [{ name: 'private', status: 'connected' }] };
  });
  const reload = vi
    .fn(async () => ({ verify, close: vi.fn() }))
    .mockRejectedValueOnce(new CodexError('RESULT_UNKNOWN', 'private-error', true))
    .mockRejectedValueOnce(new CodexError('RPC_ERROR', 'private-error'))
    .mockRejectedValueOnce(new CodexError('PROTOCOL_INCOMPATIBLE', 'private-error'));
  Object.assign(codex, { reloadMcpConfig: reload });
  for (const status of ['timeout', 'failed', 'unsupported']) {
    const result = await call('reload_mcp_config');
    expect(result).toMatchObject({ isError: true, structuredContent: { status, servers: [] } });
    expect(JSON.stringify(result)).not.toContain('private-error');
  }
  const callId = operationId();
  const running = call('reload_mcp_config', {}, session, callId);
  await vi.waitFor(() => expect(verify).toHaveBeenCalledOnce());
  observe(session, callId, 'reload_mcp_config', {}, { started: false });
  pending.resolve();
  const result = await running;
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(JSON.stringify(result)).not.toContain('private');
  expect(reload).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(records)).not.toContain('private-error');
});
