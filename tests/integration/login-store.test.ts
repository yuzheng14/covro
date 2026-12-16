import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withLogContext } from '../../src/logging/context.js';
import * as passwords from '../../src/server/login/password.js';
import { LoginStore, type PasskeyCredential } from '../../src/server/login/store.js';
import { AppError } from '../../src/shared/errors.js';
import { captureLogger } from '../fixtures/logging.js';

const password = '  isolated secret 🔐  ';
const replacement = 'another isolated secret';
const invalid = { code: 'INVALID_CREDENTIALS', status: 401 };
const limited = { code: 'AUTH_RATE_LIMITED', status: 429 };
const reauth = expect.objectContaining({ code: 'REAUTH_REQUIRED', status: 403 });
const badKey = expect.objectContaining({ code: 'PASSKEY_INVALID', status: 400 });
const minute = 60_000;
const day = 24 * 60 * minute;
const key: PasskeyCredential = {
  id: 'test-credential',
  rpId: 'one.example.test',
  name: 'Private key name',
  publicKey: 'dGVzdC1wdWJsaWMta2V5',
  counter: 0,
  createdAt: 123456,
};

let root: string;
let file: string;
let gateway: LoginStore;
let cli: LoginStore;
let logs: ReturnType<typeof captureLogger>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'covro-login-'));
  file = join(root, 'login', 'login.sqlite');
  logs = captureLogger();
  gateway = new LoginStore(root, logs.logger);
  cli = new LoginStore(root);
});

afterEach(() => {
  vi.restoreAllMocks();
  gateway.close();
  cli.close();
  rmSync(root, { recursive: true, force: true });
});

async function signIn() {
  await cli.setPassword(password, false);
  return gateway.login(password, 'Private device', false);
}

it('counts Unicode code points without trimming, including at both limits', async () => {
  expect(gateway.configured()).toBe(false);
  await expect(gateway.login(password, 'desktop', false)).rejects.toMatchObject(invalid);
  for (const weak of ['🔐'.repeat(14), 'a'.repeat(257), 'a'.repeat(14) + '\ud800']) {
    await expect(cli.setPassword(weak, false)).rejects.toMatchObject({
      code: 'WEAK_PASSWORD',
      status: 400,
    });
  }
  const minimum = ' ' + '🔐'.repeat(13) + ' ';
  await cli.setPassword(minimum, false);
  expect(gateway.configured()).toBe(true);
  const { session } = await gateway.login(minimum, 'desktop', false);
  await expect(gateway.login(minimum.trim(), 'desktop', false)).rejects.toMatchObject(invalid);
  await expect(gateway.changePassword(session.id, minimum, 'weak')).rejects.toMatchObject({
    code: 'WEAK_PASSWORD',
  });
  expect(gateway.active(session.id)).toBe(true);
  const maximum = '🔐'.repeat(256);
  await cli.setPassword(maximum, true);
  await gateway.login(maximum, 'desktop', false);
});

it('serializes competing initializations without overwriting the winner', async () => {
  const results = await Promise.allSettled([
    cli.setPassword(password, false),
    gateway.setPassword(replacement, false),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({
    reason: { code: 'AUTH_ALREADY_CONFIGURED', status: 409 },
  });
  await gateway.login(
    results[0]?.status === 'fulfilled' ? password : replacement,
    'desktop',
    false,
  );
});

it('stores only a salted verifier and a token digest and logs no credentials or device data', async () => {
  const { token, session } = await withLogContext({ requestId: 'req-1' }, signIn);
  expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  expect(gateway.session(session.id)).toBeUndefined();
  expect(gateway.session(token)).toStrictEqual(session);
  expect(gateway.sessions()).toStrictEqual([session]);
  const db = new Database(file, { readonly: true });
  const { salt, scryptV1 } = db
    .prepare<[], { salt: Buffer; scryptV1: Buffer }>('SELECT salt,scryptV1 FROM administrator')
    .get()!;
  const { tokenHash } = db
    .prepare<[], { tokenHash: Buffer }>('SELECT tokenHash FROM sessions')
    .get()!;
  db.close();
  expect(salt).toHaveLength(32);
  expect(scryptV1).toHaveLength(32);
  expect(tokenHash).toEqual(createHash('sha256').update(token).digest());
  expect(gateway.session(tokenHash.toString('base64url'))).toBeUndefined();
  expect(readFileSync(file).includes(password)).toBe(false);
  expect(readFileSync(file).includes(token)).toBe(false);
  if (process.platform !== 'win32') {
    expect(statSync(join(root, 'login')).mode & 0o777).toBe(0o700);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  }
  gateway.addPasskey(session.id, key);
  const handle = gateway.userHandle();
  await expect(gateway.login(replacement, session.device, false)).rejects.toMatchObject(invalid);
  gateway.revoke(session.id);
  gateway.revoke(session.id);
  expect(logs.records).toContainEqual(
    expect.objectContaining({
      component: 'login_store',
      event: 'login.password',
      outcome: 'success',
      requestId: 'req-1',
    }),
  );
  expect(logs.records).toContainEqual(
    expect.objectContaining({
      event: 'login.password',
      outcome: 'failed',
      errorCode: invalid.code,
    }),
  );
  expect(logs.records.filter((record) => record.event === 'login.revoked')).toHaveLength(1);
  for (const value of [
    token,
    session.id,
    session.device,
    password,
    replacement,
    root,
    key.id,
    key.name,
    key.rpId,
    key.publicKey,
    handle,
    salt.toString('hex'),
    scryptV1.toString('hex'),
  ]) {
    expect(JSON.stringify(logs.records)).not.toContain(value);
  }
});

it('throttles activity and enforces absolute expiry across connections and restarts', async () => {
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const first = await signIn();
  const long = await cli.login(password, 'mobile', true);
  expect(first.session.expiresAt).toBe(start + day);
  expect(long.session.expiresAt).toBe(start + 30 * day);
  gateway.close();
  gateway = new LoginStore(root);
  clock.mockReturnValue(start + minute - 1);
  expect(gateway.session(first.token)).toStrictEqual(first.session);
  clock.mockReturnValue(start + minute);
  expect(gateway.session(first.token)).toStrictEqual({
    ...first.session,
    lastSeenAt: start + minute,
  });
  clock.mockReturnValue(start + day);
  expect(gateway.session(first.token)).toBeUndefined();
  expect(gateway.active(first.session.id)).toBe(false);
  expect(gateway.sessions()).toStrictEqual([long.session]);
  clock.mockReturnValue(start + 30 * day - 1);
  expect(gateway.session(long.token)?.expiresAt).toBe(long.session.expiresAt);
  clock.mockReturnValue(start + 30 * day);
  expect(cli.sessions()).toStrictEqual([]);
  expect(cli.session(long.token)).toBeUndefined();
});

it('reserves the last failure slot before hashing and shares failures across operations and restarts', async () => {
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const { session } = await signIn();
  await expect(cli.login('bad', 'mobile', false)).rejects.toMatchObject(invalid);
  await expect(gateway.reauthenticate(session.id, 'bad')).rejects.toMatchObject(invalid);
  await expect(cli.changePassword(session.id, 'bad', replacement)).rejects.toMatchObject(invalid);
  await expect(gateway.login('bad', 'desktop', true)).rejects.toMatchObject(invalid);
  await gateway.reauthenticate(session.id, password);
  const last = cli.login(replacement, 'mobile', true);
  await expect(gateway.login(password, 'desktop', false)).rejects.toMatchObject(limited);
  await expect(last).rejects.toMatchObject(invalid);
  gateway.close();
  gateway = new LoginStore(root);
  clock.mockReturnValue(start + minute - 1);
  await expect(gateway.reauthenticate(session.id, password)).rejects.toMatchObject(limited);
  await expect(cli.changePassword(session.id, password, replacement)).rejects.toMatchObject(
    limited,
  );
  clock.mockReturnValue(start + minute);
  await gateway.reauthenticate(session.id, password);
});

it('caps simultaneous scrypt work and rechecks revocation before reauth and change commit', async () => {
  const { session } = await signIn();
  const other = await cli.login(password, 'mobile', true);
  const pending = Promise.allSettled([
    gateway.reauthenticate(session.id, password),
    cli.changePassword(session.id, password, replacement),
  ]);
  await expect(gateway.login(password, 'tablet', true)).rejects.toMatchObject(limited);
  cli.revokeOthers(other.session.id);
  for (const result of await pending) {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { code: 'UNAUTHENTICATED', status: 401 },
    });
  }
  expect(() => gateway.revokeOthers(session.id)).toThrow(
    expect.objectContaining({ code: 'UNAUTHENTICATED' }),
  );
  expect(gateway.sessions()).toStrictEqual([other.session]);
  await gateway.login(password, 'desktop', false);
});

it('prevents even a same-password reset from racing a successful password check', async () => {
  const { session } = await signIn();
  gateway.addPasskey(session.id, key);
  const handle = cli.userHandle();
  expect(Buffer.from(handle, 'base64url')).toHaveLength(32);
  const check = passwords.matches;
  vi.spyOn(passwords, 'matches').mockImplementationOnce(async (...args) => {
    const result = await check(...args);
    await cli.setPassword(password, true);
    return result;
  });
  await expect(gateway.login(password, 'desktop', false)).rejects.toMatchObject(invalid);
  expect(gateway.sessions()).toEqual([]);
  expect(gateway.passkeys()).toEqual([]);
  expect(gateway.userHandle()).not.toBe(handle);
  expect(() => gateway.loginWithPasskey(key, 1, 'mobile', true)).toThrow(badKey);
  await gateway.login(password, 'desktop', false);
});

it('requires a current verification for each passkey mutation and limits the list across RPs', async () => {
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const { session } = await signIn();
  const other = { ...key, id: 'other', rpId: 'two.example.test' };
  clock.mockReturnValue(start + 5 * minute - 1);
  gateway.addPasskey(session.id, key);
  expect(() => cli.addPasskey(session.id, { ...key, publicKey: 'changed' })).toThrow(badKey);
  clock.mockReturnValue(start + 5 * minute);
  expect(() => cli.addPasskey(session.id, other)).toThrow(reauth);
  expect(() => gateway.removePasskey(session.id, key.id)).toThrow(reauth);
  expect(logs.records).toContainEqual(
    expect.objectContaining({
      event: 'login.passkey_rejected',
      kind: 'remove',
      errorCode: 'REAUTH_REQUIRED',
    }),
  );
  await gateway.reauthenticate(session.id, password);
  expect(cli.sessions()[0]?.verifiedAt).toBe(start + 5 * minute);
  cli.addPasskey(session.id, other);
  expect(gateway.passkeys()).toEqual(expect.arrayContaining([key, other]));
  for (let i = 2; i < 32; i++) gateway.addPasskey(session.id, { ...key, id: 'key' + i });
  expect(() => cli.addPasskey(session.id, { ...other, id: 'overflow' })).toThrow(badKey);
  cli.removePasskey(session.id, key.id);
  expect(gateway.passkeys()).toHaveLength(31);
  gateway.revoke(session.id);
  expect(() => cli.addPasskey(session.id, key)).toThrow(reauth);
  expect(() => cli.removePasskey(session.id, other.id)).toThrow(reauth);
});

it('checks the stored RP, key and counter, then issues sessions atomically and preserves keys on password change', async () => {
  const { session } = await signIn();
  gateway.addPasskey(session.id, key);
  const handle = cli.userHandle();
  const passkeySession = cli.loginWithPasskey(key, 0, 'tablet', true);
  expect(gateway.session(passkeySession.token)).toStrictEqual(passkeySession.session);
  for (const change of [
    { rpId: 'two.example.test' },
    { publicKey: 'changed' },
    { createdAt: 123 },
    { counter: 1 },
  ]) {
    expect(() => cli.loginWithPasskey({ ...key, ...change }, 2, 'tablet', true)).toThrow(badKey);
  }
  gateway.loginWithPasskey(key, 1, 'mobile', false);
  expect(() => cli.loginWithPasskey(key, 2, 'mobile', true)).toThrow(badKey);
  expect(() => cli.loginWithPasskey({ ...key, counter: 1 }, 1, 'mobile', true)).toThrow(badKey);
  expect(() => cli.loginWithPasskey({ ...key, counter: 1 }, 0, 'mobile', true)).toThrow(badKey);
  expect(cli.sessions()).toHaveLength(3);
  await gateway.changePassword(session.id, password, replacement);
  expect(cli.userHandle()).toBe(handle);
  expect(cli.sessions()).toEqual([]);
  expect(cli.passkeys()).toStrictEqual([{ ...key, counter: 1, lastUsedAt: expect.any(Number) }]);
  await expect(gateway.login(password, 'desktop', true)).rejects.toMatchObject(invalid);
  await gateway.login(replacement, 'desktop', true);
});

it('rolls back passkey usage on session write failure and hides SQLite diagnostics', async () => {
  const { session } = await signIn();
  gateway.addPasskey(session.id, key);
  const db = new Database(file);
  db.exec(`CREATE TRIGGER reject_session BEFORE INSERT ON sessions
    BEGIN SELECT RAISE(ABORT, 'private database diagnostic'); END`);
  db.close();
  expect(() => gateway.loginWithPasskey(key, 1, 'tablet', false)).toThrow(
    expect.objectContaining({ code: 'AUTH_STORE_UNAVAILABLE', status: 500 }),
  );
  expect(cli.passkeys()).toStrictEqual([key]);
  expect(cli.sessions()).toStrictEqual([session]);
  expect(logs.records).toContainEqual(expect.objectContaining({ event: 'login.store_failed' }));
  expect(JSON.stringify(logs.records)).not.toContain('private database diagnostic');
  expect(logs.records.some((row) => row.event === 'login.passkey')).toBe(false);
});

it.skipIf(process.platform === 'win32')(
  'rejects symlinked private storage without exposing the path',
  () => {
    const nested = mkdtempSync(join(root, 'invalid-'));
    symlinkSync(root, join(nested, 'login'));
    try {
      new LoginStore(nested, logs.logger);
      expect.fail('An unexpected database was opened');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect(String(error)).not.toContain(root);
      expect(JSON.stringify(logs.records)).not.toContain(root);
    }
  },
);

it('applies saved durations only to future remembered sessions across connections and restarts', async () => {
  const admin = await signIn();
  const id = admin.session.id;
  expect(gateway.rememberDays()).toBe(30);
  const old = await gateway.login(password, 'Private device', true);
  gateway.addPasskey(id, key);
  for (const days of [0, 366, NaN, 4.2])
    expect(() => gateway.setRememberDays(id, days, 30)).toThrow(
      expect.objectContaining({ code: 'INVALID_REMEMBER_DAYS' }),
    );
  gateway.setRememberDays(id, 365, 30);
  gateway.setRememberDays(id, 365, 30);
  expect(logs.records.filter((r) => r.event === 'login.duration_changed')).toHaveLength(1);
  expect(cli.rememberDays()).toBe(365);
  expect(gateway.session(old.token)?.expiresAt).toBe(old.session.createdAt + 30 * day);
  expect(gateway.session(admin.token)?.expiresAt).toBe(admin.session.createdAt + day);
  expect(() => gateway.loginWithPasskey(key, 1, 'Private device', true, 30)).toThrow(
    expect.objectContaining({ code: 'REMEMBER_DAYS_CHANGED' }),
  );
  const annual = gateway.loginWithPasskey(key, 1, 'Private device', true, 365);
  expect(annual.session.expiresAt).toBe(annual.session.createdAt + 365 * day);
  const temporary = gateway.loginWithPasskey({ ...key, counter: 1 }, 2, 'Private device', false);
  expect(temporary.session.expiresAt).toBe(temporary.session.createdAt + day);
  const fresh = new LoginStore(root);
  try {
    expect(fresh.rememberDays()).toBe(365);
    fresh.setRememberDays(id, 1, 365);
    const single = await fresh.login(password, 'Private device', true, 1);
    expect(single.session.expiresAt).toBe(single.session.createdAt + day);
    fresh.setRememberDays(id, 30, 1);
    expect(gateway.rememberDays()).toBe(30);
    vi.spyOn(Date, 'now').mockReturnValue(single.session.expiresAt);
    expect(fresh.session(single.token)).toBeUndefined();
    expect(fresh.session(annual.token)?.expiresAt).toBe(annual.session.expiresAt);
    expect(() => fresh.setRememberDays(id, 10, 30)).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  } finally {
    fresh.close();
  }
  for (const secret of [password, old.token, key.id, 'Private device'])
    expect(JSON.stringify(logs.records)).not.toContain(secret);
});
