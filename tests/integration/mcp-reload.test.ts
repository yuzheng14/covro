import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CodexError } from '../../src/codex/transport.js';
import type { McpReloadResult } from '../../src/shared/mcp-reload.js';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
const unverified = { status: 'unverified', servers: [] };
const connected: McpReloadResult = {
  status: 'reloaded',
  servers: [{ name: 'browser', status: 'connected' }],
};
const partial: McpReloadResult = {
  status: 'partial',
  servers: [{ name: 'calendar', status: 'authenticationRequired' }],
};

function fixture() {
  const logs = captureLogger();
  const h = harness(logs.logger);
  cleanup.push(h.close);
  const verify = vi.fn(async (_id: string) => connected);
  const close = vi.fn();
  const refresh = vi.fn(async () => ({ verify, close }));
  Object.assign(h.codex, { reloadMcpConfig: refresh });
  const origin = 'http://127.0.0.1:15601';
  const config = parseConfig(
    { port: 15601, publicOrigin: [origin], dataDir: join(h.directory, 'data') },
    join(h.directory, 'config.json'),
  );
  const app = createApp({
    service: h.service,
    logger: logs.logger,
    config,
    staticDir: h.directory,
  });
  const url = origin + '/api/settings/mcp/reload';
  const post = (body: unknown, from = origin) =>
    app.request(url, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const thread = async () => {
    const op = await h.service.createThread('project', { clientOperationId: operationId() });
    return (op.result as { threadId: string }).threadId;
  };
  return { ...h, ...logs, verify, closeReceipt: close, refresh, thread, post, app, url };
}

it('shares one refresh across the instance through verification, with independent session results', async () => {
  const h = fixture();
  const a = await h.thread(),
    b = await h.thread();
  await h.service.startTurn(a, { clientOperationId: operationId(), text: 'private-task' });
  const gate = deferred<McpReloadResult>();
  h.verify.mockImplementation(async (id) => (id === a ? gate.promise : partial));
  const first = h.post({ threadId: a });
  await vi.waitFor(() => expect(h.verify).toHaveBeenCalledWith(a));
  const same = h.service.reloadMcpConfig({ threadId: a });
  const second = await h.post({ threadId: b });
  expect(await second.json()).toEqual(partial);
  expect(second.headers.get('cache-control')).toBe('no-store');
  expect(await (await h.post({})).json()).toEqual(unverified);
  expect(await (await h.post({ threadId: 'private-unknown' })).json()).toEqual(unverified);
  expect(h.refresh).toHaveBeenCalledTimes(1);
  expect(h.verify.mock.calls).toEqual([[a], [b]]);
  expect(h.closeReceipt).not.toHaveBeenCalled();
  gate.resolve(connected);
  expect(await (await first).json()).toEqual(connected);
  expect(await same).toEqual(connected);
  expect(h.closeReceipt).toHaveBeenCalledOnce();
  expect(h.codex.resumes + h.codex.interrupts + h.codex.stops).toBe(0);
  expect(h.codex.starts).toBe(1);
  const events = h.records.filter((r) => r.event === 'mcp_reload.completed');
  expect(events).toHaveLength(5);
  expect(new Set(events.map((r) => r.operationId)).size).toBe(1);
  expect(events).toContainEqual(
    expect.objectContaining({
      requestId: second.headers.get('x-request-id'),
      operationId: expect.any(String),
      threadId: b,
      codexEpoch: h.codex.epoch,
      outcome: 'partial',
      count: 1,
      durationMs: expect.any(Number),
    }),
  );
  expect(JSON.stringify(h.records)).not.toMatch(/private-task|private-unknown|calendar/);
  await h.service.reloadMcpConfig({});
  expect(h.refresh).toHaveBeenCalledTimes(2);
});

it('rejects foreign origins, extra input, unavailable runtimes, maintenance and unconfirmed compatibility', async () => {
  const h = fixture();
  expect((await h.app.request(h.url)).status).not.toBe(200);
  expect((await h.post({}, 'https://invalid.example')).status).toBe(403);
  for (const body of [
    null,
    [],
    { threadId: '' },
    { threadId: '../private' },
    { command: 'private' },
    { env: {} },
    { path: 'private' },
    { clientOperationId: 'private-value' },
  ])
    expect((await h.post(body)).status).toBe(400);
  h.service.setMaintenance(true, 'restart');
  expect((await h.post({})).status).toBe(503);
  h.service.setMaintenance(false, 'restart');
  h.codex.ready = false;
  expect((await h.post({})).status).toBe(503);
  h.codex.ready = true;
  h.codex.compatibility = 'unverified';
  expect((await h.post({})).status).toBe(409);
  expect(h.refresh).not.toHaveBeenCalled();
  expect(JSON.stringify(h.records)).not.toContain('private-value');
});

it('keeps maintenance blocked through verification and drains during shutdown', async () => {
  const h = fixture();
  const threadId = await h.thread();
  const gate = deferred<McpReloadResult>();
  h.verify.mockReturnValueOnce(gate.promise);
  const run = h.service.reloadMcpConfig({ threadId });
  expect(h.service.prepareUpdate('backup', false).ready).toBe(false);
  expect(h.service.restartBlockers()).toContain('operation');
  const stop = h.service.shutdown();
  await expect(h.service.reloadMcpConfig({})).rejects.toMatchObject({ code: 'CODEX_UNAVAILABLE' });
  expect(h.codex.stops).toBe(0);
  gate.resolve(connected);
  await Promise.all([run, stop]);
  expect(h.codex.stops).toBe(1);
  expect(h.service.prepareUpdate('backup', false).ready).toBe(true);
});

it('discards a stale read and never lets old cleanup clear a new epoch refresh', async () => {
  const h = fixture();
  const threadId = await h.thread();
  const old = deferred<McpReloadResult>(),
    fresh = deferred<McpReloadResult>();
  h.verify.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const a = h.service.reloadMcpConfig({ threadId });
  await vi.waitFor(() => expect(h.verify).toHaveBeenCalledOnce());
  h.codex.reset();
  const b = h.service.reloadMcpConfig({ threadId: await h.thread() });
  old.resolve(connected);
  expect(await a).toEqual(unverified);
  expect(await h.service.reloadMcpConfig({ threadId })).toEqual(unverified);
  fresh.resolve(partial);
  expect(await b).toEqual(partial);
  expect(h.refresh).toHaveBeenCalledTimes(2);
  expect(h.verify).toHaveBeenCalledTimes(2);
  expect(h.closeReceipt).toHaveBeenCalledTimes(2);
});

it.each([
  ['RESULT_UNKNOWN', 'timeout'],
  ['RPC_ERROR', 'failed'],
  ['PROTOCOL_INCOMPATIBLE', 'unsupported'],
])('sanitizes %s and never automatically resends', async (code, status) => {
  const h = fixture();
  h.refresh.mockRejectedValueOnce(
    new CodexError(code, 'PRIVATE_TEST /secret', true, undefined, { key: 'PRIVATE_TEST' }),
  );
  const response = await h.post({});
  expect(await response.json()).toEqual({ status, servers: [] });
  expect(h.refresh).toHaveBeenCalledOnce();
  expect(h.verify).not.toHaveBeenCalled();
  expect(h.service.restartBlockers()).toEqual([]);
  expect(h.records).toContainEqual(
    expect.objectContaining({ event: 'mcp_reload.failed', errorCode: code, uncertain: true }),
  );
  expect(JSON.stringify(h.records)).not.toContain('PRIVATE_TEST');
});

it('retains the acceptance when verification alone fails', async () => {
  const h = fixture();
  h.verify.mockRejectedValueOnce(new CodexError('RESULT_UNKNOWN', 'PRIVATE_TEST'));
  expect(await (await h.post({ threadId: await h.thread() })).json()).toEqual(unverified);
  expect(h.refresh).toHaveBeenCalledOnce();
  expect(h.records).toContainEqual(
    expect.objectContaining({ event: 'mcp_reload.verification_failed' }),
  );
  expect(JSON.stringify(h.records)).not.toContain('PRIVATE_TEST');
});
