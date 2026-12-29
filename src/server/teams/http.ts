import { overviewInput, pageInput } from './page-input.js';
import { Hono } from 'hono';
import { withLogContext } from '../../logging/context.js';
import { AppError } from '../../shared/errors.js';
import { teamAuthorizationSchema } from '../../shared/team-setup.js';
import { teamCommandSchema } from '../../shared/teams.js';
import type { ApprovalReference } from '../../shared/types.js';
import type { Identity } from '../auth.js';
import { requestDigest } from '../db/operations.js';
import type { TeamService } from './service.js';

export function teamRoutes(
  teams: TeamService,
  approvals: (members: ReadonlyMap<string, string | null>) => ApprovalReference[],
) {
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
  routes.post('/authorization', async (c) => {
    const user = c.get('teamUser');
    const result = await teams.authorizeCreation(
      user,
      teamAuthorizationSchema.parse(await c.req.json()),
    );
    user.assertCurrent();
    return c.json(result);
  });
  routes.get('/setup', async (c) => {
    const user = c.get('teamUser');
    const threadId = teamAuthorizationSchema.shape.threadId.parse(c.req.query('threadId'));
    const result = await teams.setup(user, threadId);
    user.assertCurrent();
    return c.json(result);
  });
  routes.get('/status', (c) => c.json(teams.status(leader(c.req.query('leaderThreadId')))));
  routes.get('/overview', async (c) => {
    const user = c.get('teamUser');
    const page = await teams.browserPage(
      user,
      { kind: 'overview', ...overviewInput.parse(c.req.query()) },
      approvals,
    );
    user.assertCurrent();
    return c.json(page);
  });
  routes.post('/page', async (c) => {
    const user = c.get('teamUser');
    const page = await teams.browserPage(user, pageInput.parse(await c.req.json()), approvals);
    user.assertCurrent();
    return c.json(page);
  });
  routes.get('/:teamId/reviews', (c) =>
    c.json(teams.reviews(c.get('teamUser'), c.req.param('teamId'), c.req.query('history') === '1')),
  );
  routes.post('/input', async (c) => {
    const body = await c.req.json();
    const id = typeof body?.threadId === 'string' && leader(body.threadId);
    if (!id) throw new AppError('TEAM_INVALID', 'Invalid leader.', 400);
    teams.noteInput(c.get('teamUser'), id);
    return c.json({ ok: true });
  });
  routes.get('/', async (c) => {
    const user = c.get('teamUser');
    const threadId = leader(c.req.query('leaderThreadId'));
    const snapshot = await teams.read(user, threadId);
    user.assertCurrent();
    // Only augment the authenticated browser response. Agent tools and review jobs
    // share TeamService.read and must never receive approval data.
    if (!threadId || !snapshot.enabled || !snapshot.teams.length) return c.json(snapshot);
    const members = new Map<string, string | null>();
    for (const team of snapshot.teams) {
      for (const member of team.members) {
        if (member.available && member.threadId !== threadId)
          members.set(member.threadId, member.projectId);
      }
    }
    return c.json({ ...snapshot, approvals: approvals(members) });
  });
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
