import { afterEach, expect, it, vi } from 'vitest';
import type { McpReloadResult } from '../../src/shared/mcp-reload';
import { api, HttpError } from '../../src/web/lib/api';
import { reloadError, reloadReceipt, serverLabels } from '../../src/web/lib/mcp-reload';
import { resources } from '../../src/web/i18n/resources';

afterEach(() => vi.unstubAllGlobals());

it.each([undefined, 'sample-a'])('sends only the optional verification ID %s once', async (id) => {
  const fetch = vi.fn().mockRejectedValue(new TypeError('private transport detail'));
  vi.stubGlobal('fetch', fetch);
  await expect(api.reloadMcp(id).catch(reloadError)).resolves.toBe('settings:mcp_missing');
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/api/settings/mcp/reload',
    expect.objectContaining({
      method: 'POST',
      mode: 'same-origin',
      redirect: 'error',
      credentials: 'same-origin',
      body: id ? '{"threadId":"sample-a"}' : '{}',
    }),
  );
});

it('keeps acceptance separate from evidence for the selected session', () => {
  const result: McpReloadResult = {
    status: 'reloaded',
    servers: [{ name: 'docs', status: 'connected' }],
  };
  const unverified = { message: 'settings:mcp_unverified', servers: [] };
  expect(reloadReceipt(result)).toEqual(unverified);
  expect(reloadReceipt({ status: 'reloaded', servers: [] }, 'a')).toEqual(unverified);
  for (const status of [
    'reloaded',
    'unverified',
    'partial',
    'failed',
    'timeout',
    'unsupported',
  ] as const) {
    const receipt = reloadReceipt({ ...result, status }, 'a');
    expect(receipt.message).toBe('settings:mcp_' + status);
    expect(receipt.servers).toEqual(result.servers);
    for (const locale of Object.values(resources)) {
      for (const key of [receipt.message, ...Object.values(serverLabels)])
        expect(locale.settings).toHaveProperty(key.slice('settings:'.length));
    }
  }
});

it('does not retain private text, unrecognized states or extra response fields', () => {
  const invalid = { status: 'private', servers: [] } as unknown as McpReloadResult;
  expect(reloadReceipt(invalid, 'a')).toEqual({ message: 'settings:mcp_missing', servers: [] });
  const input = {
    status: 'partial',
    extra: 'private',
    servers: [
      { name: 'docs-1', status: 'failed', error: 'private', args: ['private'] },
      { name: '/private/path', status: 'private' },
      { name: 'private@example.test', status: 'constructor' },
      { name: 'https://private.test', status: 'unknown' },
      { name: 'private\u202E', status: 'unknown' },
      { name: 'covro_private', status: 'unknown' },
      { name: 'sk-private', status: 'unknown' },
      { name: 'a'.repeat(24), status: 'unknown' },
      { name: 'x'.repeat(65), status: 'unknown' },
    ],
  } as unknown as McpReloadResult;
  expect(reloadReceipt(input, 'a').servers).toEqual([
    { name: 'docs-1', status: 'failed' },
    ...Array.from({ length: 8 }, () => ({ name: undefined, status: 'unknown' })),
  ]);
});

it.each([
  [401, 'UNAUTHENTICATED', 'errors:AUTH_REQUIRED'],
  [403, 'INVALID_ORIGIN', 'settings:mcp_forbidden'],
  [400, 'INVALID_INPUT', 'settings:mcp_rejected'],
  [409, 'COMPATIBILITY_CONFIRMATION_REQUIRED', 'errors:COMPATIBILITY_CONFIRMATION_REQUIRED'],
  [503, 'RESTART_MAINTENANCE', 'settings:restart_phase_restarting'],
  [503, 'CODEX_UNAVAILABLE', 'errors:CODEX_UNAVAILABLE'],
  [503, 'UPDATE_MAINTENANCE', 'errors:UPDATE_MAINTENANCE'],
  [503, 'BACKUP_MAINTENANCE', 'errors:BACKUP_MAINTENANCE'],
  [504, 'private', 'settings:mcp_missing'],
] as const)('maps %s %s to safe recovery guidance', (status, code, key) => {
  expect(reloadError(new HttpError(status, { code, message: 'private' }))).toBe(key);
});

it('distinguishes a client timeout from a lost receipt', () => {
  expect(reloadError(new DOMException('private', 'TimeoutError'))).toBe('settings:mcp_timeout');
  expect(reloadError(new TypeError('private'))).toBe('settings:mcp_missing');
});

it('leaves an HTML gateway timeout unconfirmed without advising a new login', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('private', { status: 504 }));
  vi.stubGlobal('fetch', fetch);
  await expect(api.reloadMcp().catch(reloadError)).resolves.toBe('settings:mcp_missing');
  expect(fetch).toHaveBeenCalledTimes(1);
});
