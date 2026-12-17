import { z } from 'zod';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((v) => v === v.trim() && !v.includes('\0'));
const version = z.int().positive();
const text = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine((v) => !!v.trim() && !v.includes('\0'));
const requestKey = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/);

export const teamSourceSchema = z.strictObject({
  threadId: id,
  projectId: id.nullable(),
  turnId: id.optional(),
  itemId: id.optional(),
});
export type TeamSource = z.infer<typeof teamSourceSchema>;

export const teamWaitingSchema = z
  .strictObject({
    kind: z.enum(['user', 'other']),
    target: text(200).optional(),
    reason: text(2000),
    source: teamSourceSchema.optional(),
  })
  .refine((wait) => wait.kind === 'user' || !!wait.target);
export type TeamWaiting = z.infer<typeof teamWaitingSchema>;

export const teamTaskStatusSchema = z.enum([
  'unassigned',
  'assigned',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
]);
export type TeamTaskStatus = z.infer<typeof teamTaskStatusSchema>;

export interface TeamMember {
  threadId: string;
  projectId: string | null;
  title: string;
  available: boolean;
}
export interface TeamTask {
  id: string;
  version: number;
  title: string;
  assigneeThreadId: string | null;
  status: TeamTaskStatus;
  nextStep: string;
  waiting: TeamWaiting | null;
  source: TeamSource;
}
export interface TeamResultRevision {
  version: number;
  title: string;
  summary: string;
  source: TeamSource;
  url?: string;
  filePath?: string;
  /** Set by the gateway when a stored reference is no longer accessible. */
  readonly fileUnavailable?: true;
}
export interface TeamResult extends TeamResultRevision {
  id: string;
  taskId: string;
  readVersion: number;
  /** Previous revisions, newest first. */
  history: TeamResultRevision[];
}
export interface Team {
  id: string;
  name: string;
  leaderThreadId: string;
  /** Team metadata and membership only. */
  version: number;
  members: TeamMember[];
  tasks: TeamTask[];
  results: TeamResult[];
}
export interface TeamsStatus {
  enabled: boolean;
  /** Instance change counter, starts at zero. */
  version: number;
  unreadCount: number;
  waitingCount: number;
}
export interface TeamsSnapshot extends TeamsStatus {
  teams: Team[];
}

export type TeamActor = { kind: 'user' } | { kind: 'agent'; threadId: string };

const roster = {
  name: text(100),
  leaderThreadId: id,
  /** Leader included automatically. */
  memberThreadIds: z
    .array(id)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
};
const nextStep = z
  .string()
  .max(2000)
  .refine((v) => !v.includes('\0'));
const title = text(300);

export const teamCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('setEnabled'),
    requestKey,
    enabled: z.boolean(),
    expectedVersion: z.int().nonnegative(),
  }),
  z.strictObject({ type: z.literal('createTeam'), requestKey, ...roster }),
  z.strictObject({
    type: z.literal('updateTeam'),
    requestKey,
    teamId: id,
    expectedVersion: version,
    ...roster,
  }),
  z.strictObject({
    type: z.literal('createTask'),
    requestKey,
    teamId: id,
    title,
    assigneeThreadId: id.nullable(),
    nextStep: nextStep.optional(),
    source: teamSourceSchema.optional(),
  }),
  z
    .strictObject({
      type: z.literal('updateTask'),
      requestKey,
      teamId: id,
      taskId: id,
      expectedVersion: version,
      title: title.optional(),
      assigneeThreadId: id.nullable().optional(),
      status: teamTaskStatusSchema.optional(),
      nextStep: nextStep.optional(),
      waiting: teamWaitingSchema.nullable().optional(),
    })
    .refine((c) =>
      [c.title, c.assigneeThreadId, c.status, c.nextStep, c.waiting].some((v) => v !== undefined),
    ),
  z
    .strictObject({
      type: z.literal('publishResult'),
      requestKey,
      teamId: id,
      taskId: id,
      expectedTaskVersion: version,
      // Omit both for a new card. A revision replaces all content and links.
      resultId: id.optional(),
      expectedVersion: version.optional(),
      title,
      summary: text(32000),
      source: teamSourceSchema.optional(),
      url: z
        .httpUrl()
        .max(2048)
        .refine((s) => {
          const url = URL.parse(s);
          return !!url && !url.username && !url.password;
        })
        .optional(),
      filePath: text(4096).optional(),
    })
    .refine((c) => !!c.resultId === !!c.expectedVersion),
  z.strictObject({ type: z.literal('markRead'), requestKey, teamId: id, resultId: id, version }),
]);
export type TeamCommand = z.infer<typeof teamCommandSchema>;

export interface TeamReceipt {
  type: TeamCommand['type'];
  requestKey: string;
  teamId?: string;
  taskId?: string;
  resultId?: string;
  /** Resource version, or the instance counter for setEnabled. */
  version: number;
  replayed: boolean;
}
