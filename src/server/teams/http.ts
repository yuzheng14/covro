import { Hono } from 'hono';
import { withLogContext } from '../../logging/context.js';
import { AppError } from '../../shared/errors.js';
import { teamCommandSchema } from '../../shared/teams.js';
import type { Identity } from '../auth.js';
import { requestDigest } from '../db/operations.js';
import type { TeamService } from './service.js';

export function teamRoutes(teams: TeamService) {
  const routes = new Hono<{
    Variables: {
      identity: Identity;
      operationId?: string;
      teamUser: { kind: 'user'; assertCurrent: () => void };
    };
  }>();

  // Authentication, body limit, no-store and maintenance run in the parent.
  // A login can expire or be revoked while Codex resolves a roster.
  routes.use('*', async (c, next) => {
    const identity = c.get('identity');
    let revoked = false;
    const stop = identity.onRevoked?.(() => {
      revoked = true;
    });
    const assertCurrent = () => {
      if (revoked || (identity.expiresAt !== undefined && identity.expiresAt <= Date.now()))
        throw new AppError('UNAUTHENTICATED', 'Login expired.', 401);
      if (c.req.raw.signal.aborted)
        throw new AppError('TEAM_REQUEST_CANCELLED', 'Teams request cancelled.', 499);
    };
    try {
      assertCurrent();
      c.set('teamUser', { kind: 'user', assertCurrent });
      await next();
    } finally {
      stop?.();
    }
  });
  const leader = (id?: string) => {
    if (id !== undefined && (!id.trim() || id.length > 256 || id.includes('\0')))
      throw new AppError('TEAM_INVALID', 'Invalid leader.', 400);
    return id;
  };
  routes.get('/status', (c) => c.json(teams.status(leader(c.req.query('leaderThreadId')))));
  routes.get('/', async (c) =>
    c.json(await teams.read(c.get('teamUser'), leader(c.req.query('leaderThreadId')))),
  );
  routes.post('/', async (c) => {
    const command = teamCommandSchema.parse(await c.req.json());
    const operationId = requestDigest(['user', command.requestKey]);
    c.set('operationId', operationId);
    const user = c.get('teamUser');
    const receipt = await withLogContext({ operationId }, () => teams.execute(user, command));
    // A send can outlive the login that authorized it.
    user.assertCurrent();
    return c.json(receipt);
  });
  return routes;
}
