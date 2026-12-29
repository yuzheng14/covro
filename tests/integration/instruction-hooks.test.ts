import { afterEach, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { CodexAdapter } from '../../src/codex/adapter.js';
import { instructionHookArguments, instructionRule } from '../../src/codex/instruction-hooks.js';
import { teamMembers, teams, teamsState } from '../../src/server/db/schema.js';
import { reviewTurn } from '../../src/server/teams/auto-review.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
const mcp = { name: 'covro_fixture', url: 'http://127.0.0.1:8941/mcp', token: 'private token' };
const id = 'thread-1';
const personal = { scope: 'session' as const, threadId: id };
const edit = (content: string, expectedVersion = 0) => ({
  content,
  expectedVersion,
  enabled: true,
});

// Exercise the production adapter and notification handling in process. No CLI, config files,
// user tasks, app-server subprocess or model calls participate in these transport assertions.
async function fixture() {
  const { logger, records } = captureLogger();
  const { service, db, close, codex } = harness(logger);
  cleanup.push(close);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread('project', { clientOperationId: operationId() });
  const store = service.instructions;
  const hooks = store.hooks;
  const adapter = new CodexAdapter({ binary: 'unused', logger, managedMcp: mcp });
  adapter.bindInstructionHooks(hooks);
  const request = vi.fn(
    async (method: string, params: Record<string, unknown>): Promise<unknown> => {
      if (method === 'thread/inject_items') return {};
      if (method === 'turn/steer') return { turnId: params.expectedTurnId };
      return { turn: { id: 'turn', items: [], status: 'inProgress' } };
    },
  );
  Object.assign(adapter, {
    state: { ...adapter.diagnostics(), ready: true, codexVersion: '0.180.0' },
    rpc: { request },
  });
  const notify = (method: string, params: Record<string, unknown>) =>
    adapter['notification']({ method, params: { threadId: id, turnId: 'turn', ...params } });
  const sent = () =>
    request.mock.calls.flatMap(([method, params]) => {
      if (method !== 'thread/inject_items') return [];
      const items = params.items as { type: string; name: string; output: string }[];
      expect(items).toMatchObject([
        { type: 'function_call_output', name: 'covro_instruction_snapshot' },
      ]);
      return [JSON.parse(items[0]!.output)];
    });
  function completed(callId = 'read', text = 'response', server = mcp.name) {
    notify('item/completed', {
      item: {
        type: 'mcpToolCall',
        tool: 'get_effective_instructions',
        id: callId,
        server,
        status: 'completed',
        result: { content: [{ type: 'text', text }] },
      },
    });
  }
  function read() {
    hooks.expectRead(id, 'turn', 'read', store.effective(id).revision, 'response');
    completed();
  }
  return {
    request,
    adapter,
    store,
    hooks,
    notify,
    sent,
    completed,
    read,
    codex,
    records,
    database: db.database,
  };
}

it('configures only session-scoped MCP hooks and emits a fixed rule and a bound version without editable content', async () => {
  const args = instructionHookArguments(mcp.name);
  expect(args).toEqual([
    '-c',
    expect.stringContaining('hooks.SessionStart='),
    '-c',
    expect.stringContaining('hooks.UserPromptSubmit='),
  ]);
  expect(args.join(' ')).toContain('^(startup|resume|compact|fork)$');
  expect(args.join(' ')).toContain('${session_id}');
  expect(args.join(' ')).not.toMatch(/trust|command|token|instructions=/);
  const { store, notify, hooks, read } = await fixture();
  store.save(personal, edit('private text'));
  const { revision } = store.effective(id);
  const run = {
    id: 'hook',
    handlerType: 'mcpTool',
    source: 'sessionFlags',
    eventName: 'userPromptSubmit',
  };
  expect(JSON.stringify(hooks.hint(id, 'UserPromptSubmit'))).not.toContain(revision);
  notify('hook/started', { run });
  const hint = JSON.stringify(hooks.hint(id, 'UserPromptSubmit'));
  expect(hint).toContain(revision);
  expect(hint).not.toContain('private text');
  expect(hooks.hint('thread-2', 'UserPromptSubmit')).toMatchObject({
    hookSpecificOutput: { additionalContext: instructionRule },
  });
  read();
  expect(hooks.hint(id, 'UserPromptSubmit')).toEqual({});
  notify('hook/completed', { run });
  expect(JSON.stringify(hooks.hint(id, 'UserPromptSubmit'))).not.toContain(revision);
});

it('delivers the live snapshot before first work, never edits user input, and revokes a departed role on steer', async () => {
  const { store, adapter, hooks, request, sent, database, records } = await fixture();
  hooks.sessionStart(id, 'startup');
  database.insert(teamsState).values({ id: 1, enabled: true, version: 1 }).run();
  database.insert(teams).values({ id: 'a', name: 'team', leaderThreadId: id, version: 1 }).run();
  database
    .insert(teamMembers)
    .values({
      teamId: 'a',
      threadId: id,
      projectId: 'project',
      role: 'web',
      responsibility: 'private duty',
    })
    .run();
  store.save(personal, edit('private personal'));
  const first = store.effective(id);
  await adapter.startTurn(id, '/fixture', 'user message');
  expect(request.mock.calls.map(([method]) => method)).toEqual([
    'thread/inject_items',
    'turn/start',
  ]);
  expect(request.mock.calls[1]![1]).toEqual({
    threadId: id,
    cwd: '/fixture',
    input: [{ type: 'text', text: 'user message', text_elements: [] }],
  });
  expect(sent()).toMatchObject([
    {
      revision: first.revision,
      layers: [
        { scope: 'instance' },
        { scope: 'team', teamId: 'a' },
        { scope: 'role', teamId: 'a', role: 'web', content: 'private duty' },
        { scope: 'session', content: 'private personal' },
      ],
    },
  ]);
  expect(store.effective(id).status).toBe('pending');
  database.delete(teamMembers).where(eq(teamMembers.teamId, 'a')).run();
  await adapter.steerTurn(id, 'turn', 'follow up');
  expect(sent()[1].layers).toEqual(store.effective(id).layers);
  expect(JSON.stringify(sent()[1])).not.toContain('private duty');
  expect(request.mock.calls.at(-1)?.[0]).toBe('turn/steer');
  expect(JSON.stringify(records)).not.toMatch(/private|user message/);
});

it('accepts only current live delivery evidence and invalidates on reconnect, compaction and fork', async () => {
  const { store, hooks, read, completed, adapter, codex, sent, notify } = await fixture();
  store.save(personal, edit('v1'));
  const status = () => store.effective(id).status;
  completed();
  expect(status()).toBe('pending');
  hooks.expectRead(id, 'turn', 'read', store.effective(id).revision, 'response');
  completed('read', 'response', 'other');
  expect(status()).toBe('pending');
  completed();
  expect(status()).toBe('verified');
  store.save(personal, edit('v2', 1));
  expect(status()).toBe('pending');
  read();
  await adapter.startTurn(id, '/fixture', 'no change');
  expect(sent()).toEqual([]);
  for (const event of ['thread/compacted', 'item/completed']) {
    notify(event, { item: { id: 'compaction', type: 'contextCompaction' } });
    expect(status()).toBe('pending');
    await adapter.startTurn(id, '/fixture', 'after compact');
    expect(sent().at(-1).layers.at(-1)).toMatchObject({ version: 2, content: 'v2' });
    read();
    expect(status()).toBe('verified');
  }
  hooks.sessionStart(id, 'resume');
  expect(status()).toBe('pending');
  read();
  codex.reset();
  expect(status()).toBe('pending');
  hooks.sessionStart('thread-2', 'fork');
  await adapter.startTurn('thread-2', '/fixture', 'fork');
  expect(sent().at(-1)).toMatchObject({
    threadId: 'thread-2',
    layers: [{ scope: 'instance' }, { scope: 'session', version: 0, content: '' }],
  });
});

it('rejects version drift, transport failures and offline MCP before dispatch, and never labels them verified', async () => {
  const { adapter, request, store, hooks, completed, notify, records } = await fixture();
  store.save(personal, edit('old'));
  request.mockImplementationOnce(async () => {
    store.save(personal, edit('new', 1));
    return {};
  });
  await expect(adapter.startTurn(id, '/fixture', 'task')).rejects.toMatchObject({
    code: 'INSTRUCTIONS_CONFLICT',
  });
  request.mockRejectedValueOnce(new Error('private failure'));
  await expect(adapter.startTurn(id, '/fixture', 'task')).rejects.toMatchObject({
    code: 'INSTRUCTIONS_UNAVAILABLE',
  });
  hooks.expectRead(id, 'turn', 'read', store.effective(id).revision, 'original');
  completed('read', 'truncated');
  expect(store.effective(id).status).toBe('unavailable');
  await expect(adapter.startTurn(id, '/fixture', 'task')).rejects.toMatchObject({
    code: 'INSTRUCTIONS_UNAVAILABLE',
  });
  notify('mcpServer/startupStatus/updated', { name: mcp.name, status: 'ready' });
  expect(store.effective(id).status).toBe('pending');
  notify('mcpServer/startupStatus/updated', { name: mcp.name, status: 'failed' });
  await expect(adapter.startToolOutputTurn(id, reviewTurn())).rejects.toMatchObject({
    code: 'INSTRUCTIONS_UNAVAILABLE',
  });
  expect(request.mock.calls.map((c) => c[0])).toEqual([
    'thread/inject_items',
    'thread/inject_items',
  ]);
  expect(JSON.stringify(records)).not.toContain('private failure');
});

it('preserves the synchronous automatic inbox claim and sends only the fixed rule and current version', async () => {
  const { adapter, request, store } = await fixture();
  store.save(personal, edit('private assignment'));
  const pending = adapter.startToolOutputTurn(id, reviewTurn());
  expect(request.mock.calls).toHaveLength(1);
  const [method, params] = request.mock.calls[0]!;
  expect(method).toBe('turn/start');
  expect(params.input).toEqual([]);
  const notice = JSON.stringify(params.toolOutput);
  expect(notice).toContain('get_effective_instructions');
  expect(notice).toContain(store.effective(id).revision);
  expect(notice).toContain('list_team_inbox');
  expect(notice).not.toContain('private assignment');
  await pending;
});
