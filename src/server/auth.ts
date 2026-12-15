import type { LoginGateway } from './login/gateway.js';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { AppConfig } from './config.js';
import { AppError } from '../shared/errors.js';
export interface Identity {
  subject?: string;
  expiresAt?: number;
  onRevoked?: (stop: () => void) => () => void;
}
/** Only the dedicated UUID route may receive binary request bodies. */
export function isAttachmentUpload(request: Request) {
  return (
    request.method === 'PUT' &&
    /^\/api\/attachments\/[0-9a-f-]{36}$/i.test(new URL(request.url).pathname)
  );
}
export function createRequestValidator(config: AppConfig) {
  const origins = new Set([
    ...config.publicOrigin,
    ...(config.auth.mode === 'password' ? [] : config.developmentOrigins),
  ]);
  const hosts = new Set([...origins].map((value) => new URL(value).host));
  return function validate(request: Request, websocket = false) {
    // Host is checked in all modes; forwarded headers never grant identity.
    const host = request.headers.get('host') ?? new URL(request.url).host;
    if (!hosts.has(host))
      throw new AppError('INVALID_HOST', 'Request Host does not match a configured origin', 403);
    const requestOrigin = request.headers.get('origin');
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if ((websocket || mutating) && (!requestOrigin || !origins.has(requestOrigin)))
      throw new AppError(
        'INVALID_ORIGIN',
        'Request Origin does not match a configured origin',
        403,
      );
    if (
      requestOrigin !== null &&
      (!origins.has(requestOrigin) ||
        (config.auth.mode === 'password' && new URL(requestOrigin).host !== host))
    )
      throw new AppError(
        'INVALID_ORIGIN',
        'Request Origin does not match a configured origin',
        403,
      );
    const expected = isAttachmentUpload(request) ? 'application/octet-stream' : 'application/json';
    if (
      mutating &&
      request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== expected
    )
      throw new AppError('INVALID_CONTENT_TYPE', 'Expected ' + expected, 415);
  };
}
export function createAuthenticator(
  config: AppConfig,
  testKey?: JWTVerifyGetKey | CryptoKey | Uint8Array,
  login?: LoginGateway,
) {
  const access = config.auth.mode === 'cloudflare-access' ? config.auth : undefined;
  const key = access
    ? (testKey ?? createRemoteJWKSet(new URL('/cdn-cgi/access/certs', access.issuer)))
    : undefined;
  const validate = createRequestValidator(config);
  return async function authenticate(request: Request, websocket = false): Promise<Identity> {
    validate(request, websocket);
    if (config.auth.mode === 'password') {
      if (!login) throw new AppError('AUTH_NOT_CONFIGURED', 'Password login is unavailable.', 503);
      return login.identity(request);
    }
    if (!access || !key) return {};
    const token = request.headers.get('cf-access-jwt-assertion');
    if (!token) throw new AppError('UNAUTHENTICATED', 'Cloudflare Access login is required', 401);
    try {
      const { payload } = await jwtVerify(token, key as JWTVerifyGetKey, {
        issuer: access.issuer,
        audience: access.audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'iss', 'aud', 'sub'],
      });
      return { subject: payload.sub!, expiresAt: payload.exp! * 1000 };
    } catch {
      throw new AppError('UNAUTHENTICATED', 'Cloudflare Access login is invalid or expired', 401);
    }
  };
}
export type Authenticator = ReturnType<typeof createAuthenticator>;
