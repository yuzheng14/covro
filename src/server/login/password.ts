import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../shared/errors.js';

// scryptV1: OWASP's 128 MiB profile, with headroom for OpenSSL's working buffers.
const options = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
export const maxConcurrent = 2;
let running = 0;

export function rateLimited() {
  return new AppError(
    'AUTH_RATE_LIMITED',
    'Too many authentication attempts. Try again later.',
    429,
  );
}

// Count Unicode code points without trimming or normalizing. Reject lone surrogates
// that UTF-8 conversion would silently turn into the same replacement character.
function valid(password: string) {
  if (typeof password !== 'string' || password.length > 512 || /[\uD800-\uDFFF]/u.test(password))
    return false;
  const length = Array.from(password).length;
  return length >= 15 && length <= 256;
}

export function requirePassword(password: string) {
  if (!valid(password))
    throw new AppError('WEAK_PASSWORD', 'Password must contain 15 to 256 Unicode characters.');
}

// Also bound memory across stores in this process, including local init/reset jobs.
export async function passwordJob<T>(work: () => Promise<T>) {
  if (running >= maxConcurrent) throw rateLimited();
  running++;
  try {
    return await work();
  } finally {
    running--;
  }
}

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function newPasswordHash(password: string) {
  const salt = randomBytes(32);
  return { salt, scryptV1: await derive(password, salt) };
}

export async function matches(password: string, salt: Buffer, expected: Buffer) {
  if (!valid(password)) return false;
  const actual = await derive(password, salt);
  try {
    return timingSafeEqual(actual, expected);
  } finally {
    actual.fill(0);
  }
}
