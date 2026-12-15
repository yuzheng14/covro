import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { LoginStore } from '../../src/server/login/store.js';
import { LoginGateway } from '../../src/server/login/gateway.js';
import type { GatewayService } from '../../src/server/service.js';
import { captureLogger } from '../fixtures/logging.js';

const teardown: (() => unknown)[] = [];
afterEach(async () => {
  for (const finish of teardown.splice(0).reverse()) await finish();
});
const origin = 'https://covro.example.org';
const pass = 'test password for local setup';
const unsafe = 'http://lan.example.org:8787';
const endpoint = '/api/settings/password-mode/';
async function fixture(origins = [origin, 'http://localhost:8787']) {
  const root = await mkdtemp(join(tmpdir(), 'covro-auth-mode-'));
  teardown.push(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'config.json');
  const log = captureLogger();
  const dataDir = join(root, 'data');
  await writeFile(path, JSON.stringify({ dataDir, publicOrigin: origins }));
  const read = async () => JSON.parse(await readFile(path, 'utf8'));
  const store = new LoginStore(dataDir);
  teardown.push(() => store.close());
  const schedule = vi.fn(async (_mode: string) => 'restart-id');
  const start = async () => {
    const config = parseConfig(await read(), path);
    const login =
      config.auth.mode === 'password' ? new LoginGateway(dataDir, log.logger) : undefined;
    if (login) teardown.push(() => login.close());
    const app = createApp({
      config,
      staticDir: root,
      login,
      logger: log.logger,
      service: {
        isInMaintenance: () => false,
        trackHttpMutation: async (next: () => Promise<void>) => next(),
      } as unknown as GatewayService,
      restart: {
        status: () => ({ supported: true, blockers: [] }),
        start: vi.fn(),
        cancel: vi.fn(),
        scheduleLoginChange: schedule,
      },
    });
    const send = (
      action: string,
      body: object = {},
      cookie = '',
      address = origin,
      host = new URL(address).host,
    ) =>
      app.request(address + endpoint + action, {
        method: 'POST',
        headers: { origin: address, host, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const prepare = async (session = '') => {
      const check = await send('check', {}, session);
      const { action, probe } = await check.json();
      const header = check.headers.get('set-cookie')!;
      expect(header).toMatch(
        /^__Host-covro-test-.*; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=60$/,
      );
      const response = await send(
        'verify',
        { probe },
        [session, header.split(';')[0]].filter(Boolean).join('; '),
      );
      expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
      const { proof } = await response.json();
      expect(proof).toBeTruthy();
      return { action, proof, confirm: true, password: pass };
    };
    return { send, prepare, login };
  };
  return { path, read, store, log, start, schedule, ...(await start()) };
}

it('offers only configured HTTPS entries without probing an insecure, mismatched or blocked address', async () => {
  const { send, store } = await fixture([origin, unsafe, 'http://localhost:8787']);
  for (const response of [
    await send('check', {}, '', unsafe),
    await send('check', {}, '', unsafe, new URL(origin).host),
  ]) {
    expect(await response.json()).toEqual({ state: 'insecure', addresses: [origin] });
    expect(response.headers.has('set-cookie')).toBe(false);
  }
  expect(await (await send('check')).json()).toEqual({ state: 'origins', addresses: [unsafe] });
  expect((await send('check', {}, '', 'https://unauthorized.example')).status).toBe(403);
  expect(store.configured()).toBe(false);
});

it('requires the exact cookie, current origin and a single-use proof, then rechecks the revision', async () => {
  const { send, prepare, path, read, store } = await fixture();
  const { probe } = await (await send('check')).json();
  expect((await send('verify', { probe })).status).toBe(409);
  const input = await prepare();
  expect((await send('apply', input, '', 'http://localhost:8787')).status).toBe(409);
  expect((await send('apply', { ...input, confirm: false })).status).toBe(400);
  await writeFile(path, JSON.stringify({ ...(await read()), port: 8989 }));
  expect((await send('apply', input)).status).toBe(409);
  expect((await send('apply', input)).status).toBe(409);
  expect(store.configured()).toBe(false);
});

it('initializes once, requires an active session to disable and the old password to re-enable', async () => {
  const { store, send, prepare, start, log, read, schedule } = await fixture();
  const first = await prepare(),
    second = await prepare();
  expect(first.action).toBe('initialize');
  expect(await (await send('apply', first)).json()).toEqual({ state: 'waiting', enabled: true });
  expect(schedule).toHaveBeenCalledWith('password');
  expect((await send('apply', { ...second, password: 'different second password' })).status).toBe(
    409,
  );
  expect((await read()).auth.mode).toBe('password');
  const active = await start();
  expect((await active.send('check')).status).toBe(401);
  const a = await store.login(pass, 'device', true);
  const cookie = active.login!.cookie(a.token, a.session).split(';')[0]!;
  const disable = await active.prepare(cookie);
  expect(disable.action).toBe('disable');
  expect((await active.send('apply', { ...disable, password: 'wrong' }, cookie)).status).toBe(401);
  expect((await read()).auth.mode).toBe('password');
  const next = await active.prepare(cookie);
  expect((await active.send('apply', next, cookie)).status).toBe(200);
  expect(schedule).toHaveBeenCalledWith('local');
  expect((await read()).auth.mode).toBe('local');
  const local = await start();
  const enable = await local.prepare();
  expect(enable.action).toBe('enable');
  expect(
    (await local.send('apply', { ...enable, password: 'a different long password' })).status,
  ).toBe(401);
  expect((await read()).auth.mode).toBe('local');
  expect((await local.send('apply', await local.prepare())).status).toBe(200);
  expect(store.active(a.session.id)).toBeFalsy();
  expect(JSON.stringify([await read(), log.records])).not.toContain(pass);
  expect(JSON.stringify(log.records)).not.toContain(first.proof);
}, 15000);

it('does not overwrite a concurrent CLI initialization or authorize a reset during verification', async () => {
  const { store, send, prepare, read } = await fixture();
  const pending = await prepare();
  await store.setPassword(pass, false);
  expect((await send('apply', pending)).status).toBe(409);
  const commit = await store.prepareModeChange(pass, false);
  await store.setPassword(pass, true);
  expect(commit).toThrow();
  expect((await read()).auth).toBeUndefined();
});

it('distinguishes a saved configuration from an unsuccessful restart reservation', async () => {
  const { send, prepare, schedule, read } = await fixture();
  schedule.mockRejectedValueOnce(new Error('cannot schedule'));
  expect(await (await send('apply', await prepare())).json()).toEqual({
    state: 'manual',
    enabled: true,
  });
  expect(await (await send('check')).json()).toEqual({ state: 'manual', enabled: true });
  expect((await read()).auth.mode).toBe('password');
  expect(schedule).toHaveBeenCalledOnce();
});

it('rejects a proxy that loses the HTTPS host and expires a verified check', async () => {
  const { store, send, prepare } = await fixture();
  expect((await send('check', {}, '', origin, 'localhost:8787')).status).toBe(403);
  const proof = await prepare();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60_000);
  try {
    expect((await send('apply', proof)).status).toBe(409);
    expect(store.configured()).toBe(false);
  } finally {
    clock.mockRestore();
  }
});
