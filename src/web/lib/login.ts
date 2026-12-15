import { HttpError, request, workspaceReadTimeout } from './api';

export interface LoginSession {
  id: string;
  device: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  remember: boolean;
}

export interface SecurityInfo {
  currentId: string;
  sessions: LoginSession[];
}

export interface LoginStatus {
  authenticated: boolean;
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
  if (error instanceof HttpError) {
    switch (error.problem.code) {
      case 'INVALID_CREDENTIALS':
        return 'auth:incorrectPassword';
      case 'AUTH_RATE_LIMITED':
        return 'auth:rateLimited';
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
