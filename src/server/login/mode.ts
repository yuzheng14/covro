import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { LoginChange, LoginCheck, LoginSaved } from '../../shared/password-mode.js';
import { restartActive, type RestartController } from '../../shared/service-restart.js';
import type { Logger } from '../../logging/logger.js';
import { errorFields } from '../../logging/fields.js';
import { createRequestValidator } from '../auth.js';
import { configSource, isLoopback, parseFileConfig, type AppConfig } from '../config.js';
import type { ConfigStore } from '../config-store.js';
import type { LoginGateway } from './gateway.js';
import { rpFor } from './passkeys.js';
import { LoginStore } from './store.js';

type Check = {
  origin: string;
  session?: string;
  revision: string;
  action: LoginChange;
  expires: number;
  cookie?: string;
};

function secure(value: string) {
  const url = new URL(value);
  return url.protocol === 'https:' || isLoopback(url.hostname);
}
const cookieName = (id: string) => '__Host-covro-test-' + id;
const cookie = (id: string, value = '') =>
  cookieName(id) +
  '=' +
  value +
  '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' +
  (value ? 60 : 0);
const empty = z.object({}).strict();
const probeSchema = z.object({ probe: z.uuid() }).strict();
const applySchema = z
  .object({
    proof: z.uuid(),
    action: z.enum(['initialize', 'enable', 'disable']),
    password: z.string().max(512),
    confirm: z.literal(true),
  })
  .strict();

export function passwordModeRoutes(
  config: AppConfig,
  settings: ConfigStore,
  logger: Logger,
  login?: LoginGateway,
  restart?: RestartController,
) {
  // These routes live behind the normal authenticated API, not the public login endpoints.
  const routes = new Hono();
  const checks = new Map<string, Check>();
  const automatic = () => Boolean(restart?.scheduleLoginChange && restart.status().supported);
  const busy = () => restart?.isPending?.() || restartActive(restart?.status().run);
  const validate = createRequestValidator({ ...config, auth: { mode: 'password' } });
  function actor(request: Request) {
    if (config.auth.mode !== 'password') return;
    if (!login) throw new AppError('UNAUTHENTICATED', 'Login required', 401);
    return login.require(request).id;
  }
  function take(request: Request, id: string, verifying: boolean) {
    validate(request);
    const saved = checks.get(id);
    if (
      !saved ||
      saved.expires <= Date.now() ||
      Boolean(saved.cookie) !== verifying ||
      saved.origin !== request.headers.get('origin') ||
      saved.session !== actor(request)
    )
      throw new AppError('LOGIN_CHECK_EXPIRED', 'Check the current address again', 409);
    checks.delete(id);
    return saved;
  }

  routes.post('/check', async (c) => {
    empty.parse(await c.req.json());
    const request = c.req.raw;
    const origin = request.headers.get('origin')!;
    const reply = (result: LoginCheck) => c.json(result);
    if (
      config.auth.mode === 'cloudflare-access' ||
      !configSource(config) ||
      configSource(config)?.development
    )
      return reply({ state: 'unavailable' });
    // Let an HTTP page show safe alternatives, but never issue a probe or
    // accept a credential on that page. Never use forwarded headers.
    if (!secure(origin) || !config.publicOrigin.includes(origin))
      return reply({
        state: 'insecure',
        addresses: config.publicOrigin.filter(
          (value) => value.startsWith('https://') && value !== origin,
        ),
      });
    if (new URL(origin).host !== request.headers.get('host'))
      throw new AppError('INVALID_HOST', 'Preserve the original Host and port', 403);
    validate(request);
    const session = actor(request);
    const snapshot = await settings.snapshot();
    const { saved } = snapshot;
    if (saved.auth.mode === 'cloudflare-access') return reply({ state: 'conflict' });
    if (saved.auth.mode !== config.auth.mode)
      return reply({
        state: busy() ? 'waiting' : 'manual',
        enabled: saved.auth.mode === 'password',
      });
    if (!snapshot.writable) return reply({ state: 'readonly' });
    if (snapshot.restartRequired) return reply({ state: 'conflict' });
    if (busy()) return reply({ state: 'busy' });
    const addresses = saved.publicOrigin.filter((value) => !secure(value));
    if (addresses.length) return reply({ state: 'origins', addresses });
    parseFileConfig({ ...saved, auth: { mode: session ? 'local' : 'password' } });
    for (const [id, item] of checks) if (item.expires <= Date.now()) checks.delete(id);
    if (checks.size >= 128) throw new AppError('AUTH_RATE_LIMITED', 'Too many checks', 429);
    let action: LoginChange = 'disable';
    if (!session) {
      const store = new LoginStore(config.dataDir, logger);
      try {
        action = store.configured() ? 'enable' : 'initialize';
      } finally {
        store.close();
      }
    }
    const probe = randomUUID();
    const value = randomUUID();
    checks.set(probe, {
      origin,
      session,
      action,
      revision: snapshot.revision,
      expires: Date.now() + 60000,
      cookie: value,
    });
    c.header('Set-Cookie', cookie(probe, value));
    return reply({
      state: 'ready',
      action,
      probe,
      domain: !!rpFor(request),
      automatic: automatic(),
    });
  });

  routes.post('/verify', async (c) => {
    const { probe } = probeSchema.parse(await c.req.json());
    const check = take(c.req.raw, probe, true);
    c.header('Set-Cookie', cookie(probe));
    const pairs = (c.req.header('cookie') ?? '').split(';').map((v) => v.trim());
    if (!pairs.includes(cookieName(probe) + '=' + check.cookie))
      throw new AppError('LOGIN_COOKIE_REQUIRED', 'Cookie was not returned', 409);
    const proof = randomUUID();
    checks.set(proof, { ...check, cookie: undefined, expires: Date.now() + 5 * 60000 });
    return c.json({ proof });
  });

  routes.post('/apply', async (c) => {
    const input = applySchema.parse(await c.req.json());
    const { revision, session, action } = take(c.req.raw, input.proof, false);
    if (input.action !== action || busy())
      throw new AppError('CONFIG_CONFLICT', 'Repeat the login checks', 409);
    const enabled = action !== 'disable';
    const mode = enabled ? 'password' : 'local';
    const store = login?.store ?? new LoginStore(config.dataDir, logger);
    try {
      const commit = await store.prepareModeChange(
        input.password,
        action === 'initialize',
        session,
      );
      await settings.changeLogin(revision, mode, () => {
        if (busy()) throw new AppError('RESTART_PENDING', 'Restart already scheduled', 409);
        commit();
      });
    } finally {
      if (!login) store.close();
    }
    logger.info('login.mode_saved', { state: mode });
    // Saving and scheduling are distinct. Never replay a password on a lost reply.
    if (automatic()) {
      try {
        await restart!.scheduleLoginChange!(mode);
        return c.json({ state: 'waiting', enabled } satisfies LoginSaved);
      } catch (error) {
        logger.warn('login.restart_not_scheduled', errorFields(error));
      }
    }
    return c.json({ state: 'manual', enabled } satisfies LoginSaved);
  });
  return routes;
}
