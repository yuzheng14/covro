import { Passkeys, rpFor } from './passkeys.js';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { maxRememberDays } from '../../shared/remember-days.js';
import { AppError } from '../../shared/errors.js';
import type { LoginGateway } from './gateway.js';

const password = z.string().max(512);
const credential = z.object({
  id: z.base64url().min(1).max(2048),
  rawId: z.base64url().min(1).max(2048),
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}),
});
const registration = z
  .object({
    requestId: z.uuid(),
    name: z.string().trim().min(1).max(60),
    credential: credential.extend({
      response: z.object({ clientDataJSON: z.base64url(), attestationObject: z.base64url() }),
    }),
  })
  .strict();
const days = z.int().min(1).max(maxRememberDays);
const rememberFields = { remember: z.boolean(), expectedDays: days.optional() };
const assertion = z
  .object({
    requestId: z.uuid(),
    ...rememberFields,
    credential: credential.extend({
      response: z.object({
        clientDataJSON: z.base64url(),
        authenticatorData: z.base64url(),
        signature: z.base64url(),
        userHandle: z.base64url(),
      }),
    }),
  })
  .strict();
const empty = z.object({}).strict();
const id = z.object({ id: z.string().min(1).max(128) }).strict();
const credentials = z.object({ password, ...rememberFields }).strict();

export function deviceName(request: Request) {
  // These labels are hints for the owner, never proof of device identity.
  const ua = request.headers.get('user-agent') ?? '';
  const browser = /Edg(?:e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /Firefox|FxiOS/.test(ua)
      ? 'Firefox'
      : /Chrome|CriOS/.test(ua)
        ? 'Chrome'
        : /Safari/.test(ua)
          ? 'Safari'
          : 'Browser';
  const os =
    /iPhone|iPad/.exec(ua)?.[0] ??
    (/Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '');
  return os ? browser + ' · ' + os : browser;
}

// Registered only in password mode, after Host, Origin and content-type checks.
// The router has no access to the agent, shell, filesystem or configuration APIs.
export function loginRoutes(gateway: LoginGateway) {
  const router = new Hono();
  const { store } = gateway;
  const keys = new Passkeys(store);
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.use(
    '*',
    bodyLimit({
      maxSize: 64 * 1024,
      onError: () => {
        throw new AppError('BODY_TOO_LARGE', 'Login request exceeds limit.', 413);
      },
    }),
  );
  router.get('/status', (c) => {
    const session = gateway.lookup(c.req.raw);
    return c.json({
      authenticated: !!session,
      rememberDays: store.rememberDays(),
      expiresAt: session?.expiresAt,
      passkeys: store.passkeys().some((key) => key.rpId === rpFor(c.req.raw)),
    });
  });
  router.post('/login', async (c) => {
    const { password, remember, expectedDays } = credentials.parse(await c.req.json());
    const result = await store.login(password, deviceName(c.req.raw), remember, expectedDays);
    c.header('Set-Cookie', gateway.cookie(result.token, result.session));
    return c.json({ ok: true });
  });
  router.post('/passkeys/login/options', async (c) => {
    empty.parse(await c.req.json());
    return c.json(await keys.loginOptions(c.req.raw));
  });
  router.post('/passkeys/login/verify', async (c) => {
    const input = assertion.parse(await c.req.json());
    const result = await keys.authenticate(
      c.req.raw,
      input.requestId,
      deviceName(c.req.raw),
      input.remember,
      input.credential,
      input.expectedDays,
    );
    c.header('Set-Cookie', gateway.cookie(result.token, result.session));
    return c.json({ ok: true });
  });
  router.use('*', async (c, next) => {
    gateway.require(c.req.raw);
    await next();
  });
  router.post('/passkeys/register/options', async (c) => {
    empty.parse(await c.req.json());
    return c.json(await keys.registrationOptions(c.req.raw, gateway.require(c.req.raw)));
  });
  router.post('/passkeys/register/verify', async (c) => {
    const input = registration.parse(await c.req.json());
    await keys.register(
      c.req.raw,
      gateway.require(c.req.raw),
      input.requestId,
      input.name,
      input.credential,
    );
    return c.json({ ok: true });
  });
  router.post('/passkeys/remove', async (c) => {
    const input = z
      .object({ id: z.string().min(1).max(2048) })
      .strict()
      .parse(await c.req.json());
    store.removePasskey(gateway.require(c.req.raw).id, input.id);
    return c.json({ ok: true });
  });
  router.post('/logout', async (c) => {
    empty.parse(await c.req.json());
    store.revoke(gateway.require(c.req.raw).id);
    gateway.sweep();
    c.header('Set-Cookie', gateway.cookie(''));
    return c.json({ ok: true });
  });
  router.get('/security', (c) => {
    const session = gateway.require(c.req.raw);
    return c.json({
      currentId: session.id,
      rememberDays: store.rememberDays(),
      sessions: store.sessions(),
      passkeys: store.passkeys().map(({ id, name, rpId, createdAt, lastUsedAt }) => ({
        id,
        name,
        rpId,
        createdAt,
        lastUsedAt,
      })),
      passkeySupported: Boolean(rpFor(c.req.raw)),
      verifiedUntil: session.verifiedAt + 300_000,
    });
  });
  router.post('/remember-days', async (c) => {
    const input = z
      .object({ days, previous: days })
      .strict()
      .parse(await c.req.json());
    store.setRememberDays(gateway.require(c.req.raw).id, input.days, input.previous);
    return c.json({ ok: true });
  });
  router.post('/reauth', async (c) => {
    const { password: input } = z
      .object({ password })
      .strict()
      .parse(await c.req.json());
    await store.reauthenticate(gateway.require(c.req.raw).id, input);
    return c.json({ ok: true });
  });
  router.post('/password', async (c) => {
    const input = z
      .object({ currentPassword: password, newPassword: password })
      .strict()
      .parse(await c.req.json());
    await store.changePassword(
      gateway.require(c.req.raw).id,
      input.currentPassword,
      input.newPassword,
    );
    gateway.sweep();
    c.header('Set-Cookie', gateway.cookie(''));
    return c.json({ ok: true });
  });
  router.post('/revoke', async (c) => {
    const input = id.parse(await c.req.json());
    const current = gateway.require(c.req.raw);
    store.revoke(input.id);
    gateway.sweep();
    if (current.id === input.id) c.header('Set-Cookie', gateway.cookie(''));
    return c.json({ ok: true });
  });
  router.post('/revoke-others', async (c) => {
    empty.parse(await c.req.json());
    store.revokeOthers(gateway.require(c.req.raw).id);
    gateway.sweep();
    return c.json({ ok: true });
  });
  return router;
}
