import { afterEach, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { packageInfo } from '../../src/cli/paths.js';
import { ManagedMcpCalls, type ManagedSessionTool } from '../../src/codex/managed-mcp.js';
import type { ThreadItem } from '../../src/codex/generated/v2/ThreadItem.js';
import type { JsonValue } from '../../src/codex/generated/serde_json/JsonValue.js';
import { captureLogger } from '../fixtures/logging.js';
import { startManagedMcp } from '../../src/server/mcp/server.js';
import type { ManagedRestartController } from '../../src/server/restart-continuation.js';
import { harness, operationId } from './domain-helpers.js';

export const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

export async function setup(
  logger?: ReturnType<typeof captureLogger>['logger'],
  withUnassigned = false,
  restart?: ManagedRestartController,
  {
    persistProjects,
    workDir,
  }: { persistProjects?: boolean; workDir?: () => string | undefined } = {},
) {
  const ctx = harness(logger, { withUnassigned, persistProjects });
  cleanup.push(ctx.close);
  const mcp = await startManagedMcp({
    service: () => ctx.service,
    instance: { build: packageInfo, updates: {}, diagnostics: () => ctx.codex.diagnostics() },
    publicOrigin: 'http://127.0.0.1:8787',
    workDir,
    logger,
    restart,
  });
  cleanup.push(mcp.close);
  const client = new Client({ name: 'covro-test', version: '1' });
  cleanup.push(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url)));
  return { ...ctx, mcp, client };
}

export type ToolArguments = Record<string, JsonValue>;

export async function setupManaged({
  withUnassigned = false,
  restart,
  persistProjects,
  workDir,
}: {
  withUnassigned?: boolean;
  restart?: ManagedRestartController;
  persistProjects?: boolean;
  workDir?: () => string | undefined;
} = {}) {
  const logging = captureLogger();
  const ctx = await setup(logging.logger, withUnassigned, restart, { persistProjects, workDir });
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
      text: 'Managed tool call',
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
