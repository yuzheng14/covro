import { z } from 'zod';
import { teamSourceSchema } from '../../shared/teams.js';
import type { TeamPageRequest } from '../../shared/team-pages.js';
const id = teamSourceSchema.shape.threadId;
const today = z.iso.date().optional();
const version = z.int().nonnegative();
const base = { teamId: id, version, today };
const window = {
  limit: z.int().min(1).max(50).optional(),
  cursor: z.string().min(1).max(128).optional(),
};
const body = { ...base, resultId: id, leaderThreadId: id.optional() };
export const overviewInput = z.strictObject({
  teamId: id.optional(),
  today,
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type OverviewInput = z.infer<typeof overviewInput>;
export const pageInput = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('children'),
    branches: z
      .array(
        z.strictObject({
          ...window,
          parentTaskId: id.optional(),
          filter: z.enum(['open', 'closed', 'all', 'issues', 'overview']),
        }),
      )
      .min(1)
      .max(20),
  }),
  z.strictObject({
    ...base,
    ...window,
    kind: z.literal('flat'),
    rootTaskId: id.optional(),
    filter: z.enum([
      'all',
      'questions',
      'checks',
      'ready',
      'deferred',
      'history',
      'pendingChanges',
      'active',
      'urgent',
      'blockers',
      'issues',
      'done',
      'cancelled',
      'waiting',
      'assigned',
      'in_progress',
      'blocked',
      'unassigned',
    ]),
  }),
  z.strictObject({ ...base, ...window, kind: z.literal('progress'), rootTaskId: id }),
  z.strictObject({ ...base, kind: z.literal('path'), taskId: id }),
  z.strictObject({ ...base, kind: z.literal('detail'), taskId: id }),
  z.strictObject({
    ...base,
    ...window,
    kind: z.literal('results'),
    taskId: id.optional(),
    rootTaskId: id.optional(),
    filter: z.enum(['all', 'unread', 'seen']),
  }),
  z.strictObject({ ...body, kind: z.literal('result') }),
  z.strictObject({ ...body, kind: z.literal('revision'), resultVersion: z.int().positive() }),
  z.strictObject({ ...body, ...window, kind: z.literal('history') }),
  z.strictObject({
    ...window,
    today,
    version: version.optional(),
    kind: z.literal('brief'),
    leaderThreadId: id,
  }),
]) satisfies z.ZodType<TeamPageRequest>;
