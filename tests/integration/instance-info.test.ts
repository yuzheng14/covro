import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, expect, it, vi } from 'vitest';
import type { InstanceInfoSource } from '../../src/server/mcp/instance-info.js';
import { startManagedMcp } from '../../src/server/mcp/server.js';
import { UpdateManager } from '../../src/updates/manager.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness } from './domain-helpers.js';

const name = 'get_instance_info';
const build = {
  version: '1.2.3-dev.4',
  covroCommit: 'a'.repeat(40),
  covroChannel: 'dev',
  covroCodex: {
    recommended: '1.0.0',
    verified: ['1.0.0'],
    unsupported: [{ version: '0.9.0', reason: 'private reason' }],
  },
} as const;
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function connect(url: string, token?: string) {
  const client = new Client({ name: 'instance-test', version: '1' });
  cleanup.push(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      // Keep client traffic separate from the server-side fetch spy.
      fetch,
      requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    }),
  );
  return client;
}

async function listen(metadata: InstanceInfoSource['build'] = build) {
  const { logger, records } = captureLogger();
  const ctx = harness(logger);
  cleanup.push(ctx.close);
  ctx.codex.codexVersion = '1.0.0';
  const updates = new UpdateManager();
  cleanup.push(() => updates.close());
  const mcp = await startManagedMcp({
    publicOrigin: 'http://127.0.0.1:15320',
    service: () => ctx.service,
    instance: { build: metadata, updates, diagnostics: () => ctx.codex.diagnostics() },
    logger,
  });
  cleanup.push(mcp.close);
  const client = await connect(mcp.url, mcp.token);
  const read = async () => {
    const result = await client.callTool({ name, arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify(result.structuredContent) },
    ]);
    return result.structuredContent;
  };
  return { ...ctx, client, mcp, updates, records, read };
}

it('requires the listener bearer and rejects all selectors', async () => {
  const { client, mcp, codex } = await listen();
  const diagnostics = vi.spyOn(codex, 'diagnostics');
  for (const token of [undefined, '0'.repeat(64)]) {
    const denied = await connect(mcp.url, token);
    expect((await denied.listTools()).tools.map((tool) => tool.name)).not.toContain(name);
    expect(await denied.callTool({ name, arguments: {} })).toMatchObject({ isError: true });
  }
  const tool = (await client.listTools()).tools.find((entry) => entry.name === name);
  expect(tool).toMatchObject({
    inputSchema: { properties: {}, additionalProperties: false },
    outputSchema: { type: 'object', additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  });
  expect(
    await client.callTool({ name, arguments: { url: 'http://example.invalid' } }),
  ).toMatchObject({
    isError: true,
  });
  expect(diagnostics).not.toHaveBeenCalled();
  expect((await client.callTool({ name })).structuredContent).toHaveProperty(
    'covro.version',
    build.version,
  );
});

it('keeps the build local to each listener across subscription changes and restarts', async () => {
  const a = await listen();
  const stable = {
    ...build,
    version: '1.2.2',
    covroCommit: 'b'.repeat(40),
    covroChannel: 'stable',
  } as const;
  const b = await listen(stable);
  b.codex.codexVersion = '2.0.0';
  const subscription = vi.spyOn(a.updates, 'subscribedChannel', 'get').mockReturnValue('beta');
  const initial = {
    covro: {
      version: build.version,
      commit: build.covroCommit,
      package_channel: 'dev',
      subscription_channel: 'beta',
    },
    codex: {
      version: '1.0.0',
      ready: true,
      compatibility: 'verified',
      recommended_version: '1.0.0',
    },
  };
  expect(await a.read()).toEqual(initial);
  const other = await b.read();
  expect(other).toMatchObject({
    covro: { version: stable.version, commit: stable.covroCommit, package_channel: 'stable' },
    codex: { version: '2.0.0', compatibility: 'unverified' },
  });
  subscription.mockReturnValue('stable');
  expect(await a.read()).toEqual({
    ...initial,
    covro: { ...initial.covro, subscription_channel: 'stable' },
  });

  await a.mcp.close();
  const next = await listen({
    ...build,
    version: '1.2.3-beta.1',
    covroChannel: 'beta',
    covroCommit: 'c'.repeat(40),
  });
  next.codex.codexVersion = '0.9.0';
  const after = await next.read();
  expect(after).toMatchObject({
    covro: { version: '1.2.3-beta.1', commit: 'c'.repeat(40), package_channel: 'beta' },
    codex: { version: '0.9.0', compatibility: 'unsupported' },
  });
  expect(JSON.stringify(after)).not.toContain('private reason');
  const expired = await connect(next.mcp.url, a.mcp.token);
  expect((await expired.callTool({ name })).isError).toBe(true);
  expect(await b.read()).toEqual(other);
});

it('returns only known fields when offline, reconnecting or missing build metadata', async () => {
  const { read, codex, records } = await listen({ version: '1.2.3' });
  codex.ready = false;
  expect(await read()).toMatchObject({
    covro: { version: '1.2.3', commit: null, package_channel: null },
    codex: { version: null, ready: false, compatibility: 'unknown', recommended_version: null },
  });
  codex.ready = true;
  expect(await read()).toMatchObject({
    codex: { version: '1.0.0', ready: true, compatibility: 'unknown' },
  });
  vi.spyOn(codex, 'diagnostics').mockImplementationOnce(() => {
    throw new Error('/private/secret');
  });
  expect(await read()).toMatchObject({
    covro: { version: '1.2.3' },
    codex: { version: null, ready: null, compatibility: 'unknown' },
  });
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp.instance_diagnostics_failed',
      requestId: expect.any(String),
    }),
  );
  expect(JSON.stringify(records)).not.toContain('/private/secret');
});

it('uses only in-memory metadata, with no lookups, writes or private diagnostics', async () => {
  const { read, codex, updates, service, db, records } = await listen({
    ...build,
    version: '/private/build',
    covroCommit: 'abc1234',
  });
  codex.codexVersion = '/private/cli';
  codex.epoch = 'private-epoch';
  const changes = db.database.$client.prepare('SELECT total_changes()').pluck();
  const before = changes.get();
  const calls = [
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network access')),
    vi.spyOn(updates, 'status'),
    vi.spyOn(updates, 'check'),
    vi.spyOn(updates, 'configure'),
    vi.spyOn(updates, 'start'),
    vi.spyOn(service, 'getSystem'),
    vi.spyOn(service, 'listProjects'),
  ];
  const result = await read();
  expect(result).toEqual({
    covro: {
      version: null,
      commit: null,
      package_channel: 'dev',
      subscription_channel: updates.subscribedChannel,
    },
    codex: { version: null, ready: true, compatibility: 'unknown', recommended_version: '1.0.0' },
  });
  for (const call of calls) expect(call).not.toHaveBeenCalled();
  expect(changes.get()).toBe(before);
  expect(JSON.stringify([records, result])).not.toContain('private');
});
