import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { AppError } from '../../shared/errors.js';
import type { LoginSession, LoginStore } from './store.js';

const lifetime = 120_000;
// Use stable, interoperable Web Crypto algorithms across supported Node versions.
// ES256, EdDSA, ES384 and RS256. Keep the verifier and the issued options aligned.
const supportedAlgorithmIDs = [-7, -8, -35, -257];
type Attempt = {
  challenge: string;
  expiresAt: number;
  origin: string;
  sessionId?: string;
};

function invalid(): never {
  throw new AppError('PASSKEY_INVALID', 'Passkey verification failed. Try again.');
}

// Only call after the gateway has validated Host and the exact configured Origin.
// Never derive a relying party from X-Forwarded-* or client-supplied JSON.
export function rpFor(request: Request) {
  const host = request.headers.get('host') ?? new URL(request.url).host;
  const hostname = new URL('https://' + host).hostname;
  if (hostname.startsWith('[') || isIP(hostname) || hostname.endsWith('.')) return;
  return hostname;
}

function entry(request: Request) {
  const origin = request.headers.get('origin');
  const rpID = rpFor(request);
  if (!origin || !rpID || new URL(origin).hostname !== rpID)
    throw new AppError('PASSKEY_UNAVAILABLE', 'Open Covro on its HTTPS domain or localhost.');
  return { origin, rpID };
}

export class Passkeys {
  private readonly attempts = new Map<string, Attempt>();
  constructor(private readonly store: LoginStore) {}

  private remember(origin: string, challenge: string, sessionId?: string) {
    const now = Date.now();
    for (const [key, value] of this.attempts) if (value.expiresAt <= now) this.attempts.delete(key);
    if (this.attempts.size >= 128)
      throw new AppError('AUTH_RATE_LIMITED', 'Too many pending requests. Try again later.', 429);
    const requestId = randomUUID();
    this.attempts.set(requestId, { challenge, expiresAt: now + lifetime, origin, sessionId });
    return requestId;
  }

  private consume(request: Request, id: string, sessionId?: string) {
    const { origin, rpID } = entry(request);
    const attempt = this.attempts.get(id);
    this.attempts.delete(id);
    if (
      !attempt ||
      attempt.expiresAt <= Date.now() ||
      attempt.sessionId !== sessionId ||
      attempt.origin !== origin
    )
      invalid();
    return {
      expectedChallenge: attempt.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    };
  }

  async registrationOptions(request: Request, session: LoginSession) {
    if (session.verifiedAt + 300_000 <= Date.now())
      throw new AppError('REAUTH_REQUIRED', 'Verify your password again.', 403);
    const { origin, rpID } = entry(request);
    const options = await generateRegistrationOptions({
      supportedAlgorithmIDs,
      rpName: 'Covro',
      rpID,
      userName: 'Covro',
      userDisplayName: 'Covro',
      userID: Buffer.from(this.store.userHandle(), 'base64url'),
      timeout: lifetime,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: this.store
        .passkeys()
        .filter((key) => key.rpId === rpID)
        .map((key) => ({ id: key.id })),
    });
    return { requestId: this.remember(origin, options.challenge, session.id), options };
  }

  async register(
    request: Request,
    session: LoginSession,
    requestId: string,
    name: string,
    response: RegistrationResponseJSON,
  ) {
    const expected = this.consume(request, requestId, session.id);
    const result = await verifyRegistrationResponse({
      ...expected,
      response,
      supportedAlgorithmIDs,
    }).catch(invalid);
    if (!result.verified) invalid();
    const { credential } = result.registrationInfo;
    if (credential.id !== response.id) invalid();
    // Recheck freshness and revocation inside the same transaction as the write.
    this.store.addPasskey(session.id, {
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      rpId: expected.expectedRPID,
      counter: credential.counter,
      name,
      createdAt: Date.now(),
    });
  }

  async loginOptions(request: Request) {
    const { origin, rpID } = entry(request);
    if (!this.store.passkeys().some((key) => key.rpId === rpID)) invalid();
    // Discoverable credentials keep the list of registered ids private.
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'required',
      timeout: lifetime,
    });
    return { requestId: this.remember(origin, options.challenge), options };
  }

  async authenticate(
    request: Request,
    requestId: string,
    device: string,
    remember: boolean,
    response: AuthenticationResponseJSON,
    expectedDays?: number,
  ) {
    const expected = this.consume(request, requestId);
    const key = this.store
      .passkeys()
      .find((k) => k.id === response.id && k.rpId === expected.expectedRPID);
    if (!key || response.response?.userHandle !== this.store.userHandle()) invalid();
    const result = await verifyAuthenticationResponse({
      ...expected,
      response,
      credential: {
        id: key.id,
        publicKey: Buffer.from(key.publicKey, 'base64url'),
        counter: key.counter,
      },
    }).catch(invalid);
    if (!result.verified) invalid();
    return this.store.loginWithPasskey(
      key,
      result.authenticationInfo.newCounter,
      device,
      remember,
      expectedDays,
    );
  }
}
