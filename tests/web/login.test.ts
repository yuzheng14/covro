import { afterEach, expect, it, vi } from 'vitest';
import { authPost, loginError, loginStatus, passwordError } from '../../src/web/lib/login';
import { watchSession } from '../../src/web/lib/login-session';
import { HttpError, request } from '../../src/web/lib/api';

afterEach(() => vi.unstubAllGlobals());

it('counts Unicode code points and keeps spaces significant in both password fields', () => {
  for (const size of [14, 15, 256, 257]) {
    const value = ' ' + '🔐'.repeat(size - 1);
    expect(passwordError(value, value)).toBe(
      size === 14 || size === 257 ? 'auth:passwordLength' : undefined,
    );
  }
  expect(passwordError(' '.repeat(15), ' '.repeat(16))).toBe('auth:mismatch');
});

it('only invalidates the workspace for an expired session, without replaying the request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const end = vi.fn();
  const stop = watchSession(end);
  try {
    for (const [status, code] of [
      [401, 'INVALID_CREDENTIALS'],
      [403, 'REAUTH_REQUIRED'],
      [429, 'AUTH_RATE_LIMITED'],
      [401, 'UNAUTHENTICATED'],
    ] as const) {
      fetch.mockResolvedValueOnce(
        Response.json({ error: { code, message: 'untrusted' } }, { status }),
      );
      await expect(request('/api/auth/password', {})).rejects.toMatchObject({
        authenticationRequired: code === 'UNAUTHENTICATED',
      });
      expect(end).toHaveBeenCalledTimes(code === 'UNAUTHENTICATED' ? 1 : 0);
    }
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(
      loginError(new HttpError(429, { code: 'AUTH_RATE_LIMITED', message: 'untrusted' })),
    ).toBe('auth:rateLimited');
  } finally {
    stop();
  }
});

it('rejects malformed login responses and forbids following password redirects', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ authenticated: 'false' }))
    .mockResolvedValueOnce(Response.json({ ok: false }));
  vi.stubGlobal('fetch', fetch);
  await expect(loginStatus(new AbortController().signal)).rejects.toThrow();
  await expect(authPost('login', { password: 'test', remember: false })).rejects.toThrow();
  expect(fetch).toHaveBeenLastCalledWith(
    '/api/auth/login',
    expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
    }),
  );
});

it('distinguishes passkey cancellation, duplicate credentials and unavailable domains', () => {
  expect(loginError(new DOMException('untrusted', 'NotAllowedError'))).toBe(
    'auth:passkeyCancelled',
  );
  expect(loginError(new DOMException('untrusted', 'InvalidStateError'))).toBe('auth:passkeyExists');
  expect(
    loginError(new HttpError(400, { code: 'PASSKEY_UNAVAILABLE', message: 'untrusted' })),
  ).toBe('auth:passkeyDomain');
  expect(loginError(new HttpError(400, { code: 'PASSKEY_INVALID', message: 'untrusted' }))).toBe(
    'auth:passkeyInvalid',
  );
});
