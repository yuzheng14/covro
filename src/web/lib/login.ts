import { validRememberDays } from '../../shared/remember-days';
import { HttpError, request, workspaceReadTimeout } from './api';

export interface LoginSession {
  id: string;
  device: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  remember: boolean;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  rpId: string;
  createdAt: number;
  lastUsedAt?: number;
}

export interface SecurityInfo {
  rememberDays: number;
  passkeys: PasskeyInfo[];
  passkeySupported: boolean;
  verifiedUntil: number;
  currentId: string;
  sessions: LoginSession[];
}

export interface LoginStatus {
  rememberDays: number;
  authenticated: boolean;
  passkeys: boolean;
  expiresAt?: number;
}

export async function loginStatus(signal: AbortSignal) {
  const status = await request<LoginStatus>(
    '/api/auth/status',
    undefined,
    AbortSignal.any([signal, AbortSignal.timeout(workspaceReadTimeout)]),
  );
  if (
    typeof status?.authenticated !== 'boolean' ||
    typeof status.passkeys !== 'boolean' ||
    !validRememberDays(status.rememberDays) ||
    (status.expiresAt !== undefined && !Number.isFinite(status.expiresAt))
  )
    throw new Error('Invalid login status');
  return status;
}

export async function authPost(path: string, body: object) {
  const result = await request<{ ok: true }>('/api/auth/' + path, body);
  if (result?.ok !== true) throw new Error('Invalid login response');
}

export function loginError(error: unknown) {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'AbortError':
        return 'auth:passkeyCancelled';
      case 'InvalidStateError':
        return 'auth:passkeyExists';
      case 'SecurityError':
      case 'NotSupportedError':
        return 'auth:passkeyUnsupported';
    }
  }
  if (error instanceof HttpError) {
    switch (error.problem.code) {
      case 'REMEMBER_DAYS_CHANGED':
        return 'auth:durationChanged';
      case 'INVALID_CREDENTIALS':
        return 'auth:incorrectPassword';
      case 'AUTH_RATE_LIMITED':
        return 'auth:rateLimited';
      case 'PASSKEY_INVALID':
        return 'auth:passkeyInvalid';
      case 'PASSKEY_UNAVAILABLE':
        return 'auth:passkeyDomain';
      case 'WEAK_PASSWORD':
        return 'auth:passwordLength';
    }
  }
  return 'common:requestFailed';
}

export function passwordError(password: string, confirmation: string) {
  const length = Array.from(password).length;
  if (length < 15 || length > 256) return 'auth:passwordLength';
  if (password !== confirmation) return 'auth:mismatch';
}
