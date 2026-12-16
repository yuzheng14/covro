import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { afterEach, expect, it } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { ConfigStore } from '../../src/server/config-store.js';
import { LoginStore } from '../../src/server/login/store.js';
import { startGateway } from '../../src/server/main.js';
import { CodexAdapter } from '../../src/codex/adapter.js';
import { captureLogger } from '../fixtures/logging.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});
const password = 'local test password 42';
const auth = { mode: 'password' };
async function fixture() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  await new Promise<void>((done) => probe.close(() => done()));
  const root = await mkdtemp(join(tmpdir(), 'covro-password-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const origin = 'http://127.0.0.1:' + address.port;
  const configPath = join(root, 'config.json');
  const raw = {
    auth,
    port: address.port,
    publicOrigin: [origin, origin.replace('127.0.0.1', 'localhost')],
    dataDir: join(root, 'data'),
  };
  await writeFile(configPath, JSON.stringify(raw));
  const config = parseConfig(raw, configPath);
  const staticDir = join(root, 'web');
  await mkdir(staticDir);
  await writeFile(join(staticDir, 'index.html'), '<html><head></head><body></body></html>');
  const store = new LoginStore(config.dataDir);
  cleanups.push(() => store.close());
  const logs = captureLogger();
  const start = async () => {
    const codex = new CodexAdapter({
      binary: process.execPath,
      args: ['--import', 'tsx', resolve('tests/fixtures/app-server.ts')],
    });
    const runtime = await startGateway(config, { staticDir, logger: logs.logger, codex });
    cleanups.push(runtime.close);
    return runtime;
  };
  const request = (
    path: string,
    cookie = '',
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, cookie, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const login = async (remember = false) => {
    const response = await request('/api/auth/login', '', { password, remember });
    expect(await response.json()).toEqual({ ok: true });
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^__Host-covro-/);
    expect(cookie).toContain('Path=/; HttpOnly; Secure; SameSite=Lax');
    expect(cookie.includes('Max-Age=')).toBe(remember);
    return cookie.split(';')[0]!;
  };
  const socket = async (cookie: string) => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws?overview=1', {
      origin,
      headers: { cookie },
    });
    await once(ws, 'open');
    cleanups.push(() => ws.terminate());
    return ws;
  };
  return { origin, start, config, request, login, socket, store, logs };
}

it('requires host-side setup and refuses a downgrade through import or save', async () => {
  const { config, start, request, store } = await fixture();
  await expect(start()).rejects.toMatchObject({ code: 'AUTH_NOT_CONFIGURED' });
  await store.setPassword(password, false);
  await start();
  expect((await request('/api/system')).status).toBe(401);
  const settings = new ConfigStore(config);
  const { revision, saved } = await settings.snapshot();
  const local = { ...saved, auth: { mode: 'local' } };
  expect(await settings.previewImport({ config: local })).toMatchObject({
    config: { auth },
    preserved: ['auth'],
  });
  await expect(settings.save({ revision, config: local })).rejects.toMatchObject({
    code: 'CONFIG_PROTECTED',
  });
  for (const unsafe of [
    { host: '0.0.0.0' },
    { publicOrigin: ['http://remote.example'] },
    { auth: { ...auth, password } },
  ])
    expect(() => parseConfig({ auth, ...unsafe }, '/config')).toThrow();
});

it('serves the sign-in UI while protecting business APIs, media, sockets and credentials', async () => {
  const { origin, start, request, login, store, logs } = await fixture();
  await store.setPassword(password, false);
  await start();
  for (const path of ['/', '/index.html', '/thread/example']) {
    const page = await request(path, '', undefined, { accept: 'text/html' });
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(await page.text()).toContain('name="covro-auth" content="password"');
  }
  expect(await (await request('/api/auth/status')).json()).toEqual({
    authenticated: false,
    rememberDays: 30,
    passkeys: false,
  });
  for (const path of [
    '/api/auth/security',
    '/api/system',
    '/api/projects',
    '/api/threads/example/video',
    '/api/threads/example/audio',
    '/api/threads/example/attachments/abc',
    '/api/config',
    '/api/history-cache-context',
    '/ws',
  ]) {
    expect((await request(path)).status, path).toBe(401);
  }
  const refused = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { origin });
  expect((await once(refused, 'error'))[0].message).toContain('401');
  for (const bad of ['null', 'https://other.test', '', origin.replace('127.0.0.1', 'localhost')]) {
    expect(
      (await request('/api/auth/login', '', { password, remember: false }, { origin: bad })).status,
    ).toBe(403);
  }
  expect(
    (await request('/api/auth/login', '', { password: 'incorrect', remember: false })).status,
  ).toBe(401);
  const cookie = await login();
  expect((await request('/api/system', cookie)).status).toBe(200);
  const info = await (await request('/api/auth/security', cookie)).json();
  expect(info.sessions).toHaveLength(1);
  const token = cookie.split('=')[1]!;
  expect(JSON.stringify(info)).not.toContain(token);
  expect((await request('/api/system', cookie.replace(token, info.currentId))).status).toBe(401);
  expect((await request('/api/system', cookie + '; ' + cookie)).status).toBe(401);
  expect(JSON.stringify(logs.records)).not.toContain(token);
  expect(JSON.stringify(logs.records)).not.toContain(password);
  expect(JSON.stringify(logs.records)).not.toContain('incorrect');
});

it('persists logins across service restarts and disconnects only the revoked device', async () => {
  const { start, request, login, socket, store } = await fixture();
  await store.setPassword(password, false);
  const first = await start();
  const a = await login(true);
  await first.close();
  await start();
  expect((await request('/api/system', a)).status).toBe(200);
  const b = await login();
  const wsA = await socket(a),
    wsB = await socket(b);
  const id = (await (await request('/api/auth/security', b)).json()).currentId;
  const closedB = once(wsB, 'close');
  expect((await request('/api/auth/revoke', a, { id })).status).toBe(200);
  expect((await closedB)[0]).toBe(4001);
  expect(wsA.readyState).toBe(WebSocket.OPEN);
  expect((await request('/api/system', b)).status).toBe(401);
  const closedA = once(wsA, 'close');
  const logout = await request('/api/auth/logout', a, {});
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
  expect((await closedA)[0]).toBe(4001);
  expect((await request('/api/system', a)).status).toBe(401);
}, 20000);

it('requires the old password, revokes old sessions, and observes a CLI reset from a separate connection', async () => {
  const { start, request, login, socket, store } = await fixture();
  await store.setPassword(password, false);
  await start();
  const a = await login(),
    b = await login();
  const newPassword = password + ' changed';
  expect(
    (await request('/api/auth/password', a, { currentPassword: 'wrong', newPassword })).status,
  ).toBe(401);
  expect((await request('/api/auth/revoke-others', a, {})).status).toBe(200);
  expect((await request('/api/system', b)).status).toBe(401);
  expect(
    (await request('/api/auth/password', a, { currentPassword: password, newPassword })).status,
  ).toBe(200);
  expect((await request('/api/system', a)).status).toBe(401);
  const response = await request('/api/auth/login', '', { password: newPassword, remember: true });
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  const closed = once(await socket(cookie), 'close');
  await store.setPassword(password, true);
  expect((await closed)[0]).toBe(4001);
  expect((await request('/api/system', cookie)).status).toBe(401);
}, 15000);

it('keeps the duration on the server and only issues the advertised remembered cookie', async () => {
  const { start, request, login, store } = await fixture();
  await store.setPassword(password, false);
  await start();
  const path = '/api/auth/remember-days';
  const change = { days: 7, previous: 30 };
  expect((await request(path, '', change)).status).toBe(401);
  const cookie = await login();
  for (const days of [0, -1, 1.5, 366, '7', null, undefined]) {
    expect((await request(path, cookie, { ...change, days })).status).toBe(400);
  }
  expect((await request(path, cookie, change)).status).toBe(200);
  expect((await request(path, cookie, { ...change, days: 365 })).status).toBe(409);
  expect(await (await request('/api/auth/security', cookie)).json()).toMatchObject({
    rememberDays: 7,
  });
  expect(await (await request('/api/auth/status')).json()).toEqual({
    authenticated: false,
    passkeys: false,
    rememberDays: 7,
  });
  const stale = await request('/api/auth/login', '', {
    password,
    remember: true,
    expectedDays: 30,
  });
  expect(stale.status).toBe(409);
  expect(stale.headers.has('set-cookie')).toBe(false);
  const result = await request('/api/auth/login', '', {
    password,
    remember: true,
    expectedDays: 7,
  });
  const age = Number(result.headers.get('set-cookie')?.match(/Max-Age=(\d+)/)?.[1]);
  expect(age).toBeGreaterThanOrEqual(7 * 86400 - 2);
  expect(age).toBeLessThanOrEqual(7 * 86400);
  await login(false);
});
