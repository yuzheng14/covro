import { request } from './api';
import { authPost } from './login';

export function supportsPasskeys() {
  return (
    window.isSecureContext &&
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.prototype.toJSON === 'function' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  );
}

interface Challenge<T> {
  requestId: string;
  options: T;
}

function serialize(credential: Credential | null) {
  if (!(credential instanceof PublicKeyCredential)) throw new DOMException('', 'NotAllowedError');
  return credential.toJSON();
}

export async function registerPasskey(name: string, signal: AbortSignal) {
  const { requestId, options } = await request<Challenge<PublicKeyCredentialCreationOptionsJSON>>(
    '/api/auth/passkeys/register/options',
    {},
    AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
  );
  const credential = await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    signal,
  });
  signal.throwIfAborted();
  await authPost('passkeys/register/verify', {
    requestId,
    credential: serialize(credential),
    name,
  });
}

export async function signInWithPasskey(remember: boolean, expectedDays?: number) {
  const { requestId, options } = await request<Challenge<PublicKeyCredentialRequestOptionsJSON>>(
    '/api/auth/passkeys/login/options',
    {},
  );
  const credential = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
  });
  await authPost('passkeys/login/verify', {
    requestId,
    credential: serialize(credential),
    remember,
    expectedDays,
  });
}
