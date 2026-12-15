import { expect, it } from 'vitest';
import { matches, passwordJob, requirePassword } from '../../src/server/login/password.js';

it('keeps the v1 verifier compatible with scrypt N=131072, r=8, p=1 and UTF-8 input', async () => {
  const salt = Buffer.from('a fixed salt for a password test');
  const expected = Buffer.from(
    'ccfe2f3aba9cd468e6c67d061cbfa93fa2efeedc928774b3827b0a1281f17d5e',
    'hex',
  );
  expect(await matches('scrypt fixture 🔐', salt, expected)).toBe(true);
  expect(await matches('scrypt fixture 🔑', salt, expected)).toBe(false);
});

it('accepts whitespace without applying a composition policy', () => {
  expect(() => requirePassword(' '.repeat(15))).not.toThrow();
  expect(() => requirePassword(' '.repeat(14))).toThrow(
    expect.objectContaining({ code: 'WEAK_PASSWORD' }),
  );
});

it('returns process capacity after a failed password job', async () => {
  await expect(
    passwordJob(async () => {
      throw new Error('failed');
    }),
  ).rejects.toThrow('failed');
  const first = passwordJob(async () => 1);
  const second = passwordJob(async () => 2);
  await expect(passwordJob(async () => 3)).rejects.toMatchObject({
    code: 'AUTH_RATE_LIMITED',
    status: 429,
  });
  expect(await Promise.all([first, second])).toEqual([1, 2]);
});
