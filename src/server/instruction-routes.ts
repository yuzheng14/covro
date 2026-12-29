import { Hono, type Context } from 'hono';
import { AppError } from '../shared/errors.js';
import { saveInstructionsSchema } from '../shared/instructions.js';
import { idSchema } from '../shared/validation.js';
import type { Identity } from './auth.js';
import type { InstructionService, InstructionTarget } from './instructions.js';

type Env = { Variables: { identity: Identity } };

// The parent router authenticates, checks origins, limits bodies and gates maintenance.
export function instructionRoutes(service: InstructionService) {
  const routes = new Hono<Env>();
  function register(path: string, target: (c: Context<Env>) => InstructionTarget) {
    routes.get(path, (c) => c.json(service.read(target(c))));
    routes.post(path, async (c) => {
      const identity = c.get('identity');
      let revoked = false;
      const release = identity.onRevoked?.(() => {
        revoked = true;
      });
      try {
        const input = saveInstructionsSchema.parse(await c.req.json());
        if (revoked || (identity.expiresAt !== undefined && identity.expiresAt <= Date.now()))
          throw new AppError('UNAUTHENTICATED', 'Login expired.', 401);
        if (c.req.raw.signal.aborted)
          throw new AppError('REQUEST_CANCELLED', 'Request cancelled.', 499);
        return c.json(service.save(target(c), input));
      } finally {
        release?.();
      }
    });
  }
  register('/instructions/instance', () => ({ scope: 'instance' }));
  register('/teams/:teamId/instructions', (c) => ({
    scope: 'team',
    teamId: idSchema.parse(c.req.param('teamId')),
  }));
  register('/threads/:threadId/instructions', (c) => ({
    scope: 'session',
    threadId: idSchema.parse(c.req.param('threadId')),
  }));
  routes.get('/threads/:threadId/instructions/effective', (c) =>
    c.json(service.effective(idSchema.parse(c.req.param('threadId')))),
  );
  return routes;
}
