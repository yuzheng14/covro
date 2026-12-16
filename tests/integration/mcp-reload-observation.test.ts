import { expect, it, vi } from 'vitest';
import { checkMcpStartup, McpReloadObservation } from '../../src/codex/mcp-reload.js';
import type { McpServerStatus } from '../../src/codex/generated/v2/McpServerStatus.js';

function server(
  name: string,
  runtimeStatus: McpServerStatus['runtimeStatus'] = 'connected',
  overrides: Partial<McpServerStatus> = {},
): McpServerStatus {
  return {
    name,
    runtimeStatus,
    environmentId: 'private-env',
    authStatus: 'unsupported',
    pluginId: 'private-plugin',
    httpOrigin: 'https://private.example',
    httpUrl: 'https://private.example/token',
    serverInfo: null,
    serverCapabilities: null,
    toolListMeta: null,
    tools: {},
    toolsError: null,
    resources: [],
    resourceTemplates: [],
    ...overrides,
  };
}
it('uses only matching startup signals, including authentication failures, across status pages', async () => {
  const probe = new McpReloadObservation();
  const notify = (name: string, status: string, options = {}) =>
    probe.observe({
      method: 'mcpServer/startupStatus/updated',
      params: {
        name,
        status,
        threadId: 't1',
        environmentId: 'private-env',
        error: 'private-error',
        ...options,
      },
    });
  notify('alpha', 'failed', { threadId: 't2' });
  notify('alpha', 'failed', { environmentId: 'other' });
  notify('beta', 'failed', { failureReason: 'reauthenticationRequired' });
  notify('gamma', 'ready');
  notify('delta', 'cancelled');
  notify('epsilon', 'starting');
  notify('zeta', 'failed');
  notify('zeta', 'ready');
  const request = vi.fn(async (cursor: string | null) =>
    cursor
      ? {
          data: [
            server('delta', null),
            server('epsilon', null),
            server('zeta'),
            server('hidden', 'disabled'),
            server('cold', 'notStarted'),
            server('remote', 'failed'),
            server('auth', 'connected', { authStatus: 'notLoggedIn' }),
            server('catalog', 'connected', { toolsError: 'private-detail' }),
          ],
          nextCursor: null,
        }
      : {
          data: [
            server('alpha'),
            server('beta', 'failed'),
            server('gamma', null),
            server('covro_private'),
            server('file:///private'),
            server('sk-private'),
            server('name@private.example'),
            server('secret\nprivate'),
          ],
          nextCursor: 'private-cursor',
        },
  );
  const result = await probe.read('t1', 'covro_private', request);
  expect(request.mock.calls).toEqual([[null], ['private-cursor']]);
  expect(result).toEqual({
    status: 'partial',
    servers: [
      { name: 'alpha', status: 'connected' },
      { name: 'beta', status: 'authenticationRequired' },
      { name: 'gamma', status: 'unknown' },
      { name: 'delta', status: 'cancelled' },
      { name: 'epsilon', status: 'starting' },
      { name: 'zeta', status: 'connected' },
      { name: 'hidden', status: 'disabled' },
      { name: 'cold', status: 'notStarted' },
      { name: 'remote', status: 'failed' },
      { name: 'auth', status: 'authenticationRequired' },
      { name: 'catalog', status: 'failed' },
    ],
  });
  expect(JSON.stringify(result)).not.toContain('private');
});
it('does not certify empty, disabled, redacted, pending or missing runtime states', async () => {
  for (const data of [
    [],
    [server('covro_self')],
    [server('a', 'disabled')],
    [server('b'), server('secret/token')],
    [server('c', 'starting')],
    [server('d', null)],
  ]) {
    const result = await new McpReloadObservation().read('t', 'covro_self', async () => ({
      data,
      nextCursor: null,
    }));
    expect(result.status).toBe('unverified');
  }
});
it('rejects looping pagination instead of confirming an incomplete inventory', async () => {
  const probe = new McpReloadObservation();
  const page = vi.fn(async () => ({ data: [server('browser')], nextCursor: 'hidden' }));
  await expect(probe.read('t', undefined, page)).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' });
  expect(page).toHaveBeenCalledTimes(2);
});

it('rechecks starting inventories without repeating the reload or trusting a late cancellation', async () => {
  const probe = new McpReloadObservation();
  const page = vi
    .fn()
    .mockResolvedValueOnce({ data: [server('alpha', 'starting')], nextCursor: null })
    .mockResolvedValue({ data: [server('alpha')], nextCursor: null });
  probe.observe({
    method: 'mcpServer/startupStatus/updated',
    params: { threadId: 't', environmentId: 'private-env', name: 'alpha', status: 'cancelled' },
  });
  expect(await checkMcpStartup(() => probe.read('t', undefined, page))).toEqual({
    status: 'reloaded',
    servers: [{ name: 'alpha', status: 'connected' }],
  });
  expect(page).toHaveBeenCalledTimes(2);
});
