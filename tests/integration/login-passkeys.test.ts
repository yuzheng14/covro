import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { LoginStore } from '../../src/server/login/store.js';
import { Passkeys, rpFor } from '../../src/server/login/passkeys.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0).reverse()) await close();
});
function entry(origin = 'https://covro.example.test') {
  return new Request('http://127.0.0.1:8787/api/auth', {
    headers: { host: new URL(origin).host, origin },
  });
}
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'covro-keys-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const store = new LoginStore(root);
  cleanups.push(() => store.close());
  const pass = randomBytes(24).toString('base64url');
  await store.setPassword(pass, false);
  const { session } = await store.login(pass, 'test device', false);
  return { store, session, keys: new Passkeys(store) };
}
it('binds the relying party to the configured host and requires a recent login', async () => {
  const { session, keys, store } = await setup();
  expect(rpFor(entry('http://127.0.0.1:8787'))).toBeUndefined();
  expect(rpFor(entry('https://[::1]'))).toBeUndefined();
  expect(rpFor(entry('http://localhost:8787'))).toBe('localhost');
  await expect(
    keys.registrationOptions(entry(), { ...session, verifiedAt: Date.now() - 300001 }),
  ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
  const { options } = await keys.registrationOptions(entry(), session);
  expect(options).toMatchObject({
    rp: { id: 'covro.example.test' },
    user: { id: store.userHandle() },
    authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
  });
  expect(options.challenge.length).toBeGreaterThanOrEqual(32);
});

it('consumes registration challenges on mismatch, expiry and failed verification', async () => {
  const { session, keys, store } = await setup();
  const req = entry();
  // A malformed response must never add a credential or allow another attempt.
  const invalid = {} as RegistrationResponseJSON;
  for (const reason of ['other-session', 'other-origin', 'invalid-response', 'expired']) {
    const { requestId } = await keys.registrationOptions(req, session);
    const current = reason === 'other-session' ? { ...session, id: 'different' } : session;
    const currentRequest = reason === 'other-origin' ? entry('https://other.example.test') : req;
    if (reason === 'expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 121000);
    await expect(
      keys.register(currentRequest, current, requestId, 'Demo', invalid),
    ).rejects.toMatchObject({ code: 'PASSKEY_INVALID' });
    vi.restoreAllMocks();
    expect(Reflect.get(keys, 'attempts').has(requestId)).toBe(false);
  }
  expect(store.passkeys()).toEqual([]);
});
