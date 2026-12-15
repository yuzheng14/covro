import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { LoginGateway } from './gateway.js';

const password = z.string().max(512);
const empty = z.object({}).strict();
const id = z.object({ id: z.string().min(1).max(128) }).strict();
const credentials = z.object({ password, remember: z.boolean() }).strict();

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
    return c.json({ authenticated: !!session, expiresAt: session?.expiresAt, passkeys: false });
  });
  router.post('/login', async (c) => {
    const { password, remember } = credentials.parse(await c.req.json());
    const result = await store.login(password, deviceName(c.req.raw), remember);
    c.header('Set-Cookie', gateway.cookie(result.token, result.session));
    return c.json({ ok: true });
  });
  router.use('*', async (c, next) => {
    gateway.require(c.req.raw);
    await next();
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
      sessions: store.sessions(),
      passkeys: [],
      passkeySupported: false,
      verifiedUntil: session.verifiedAt + 300_000,
    });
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
