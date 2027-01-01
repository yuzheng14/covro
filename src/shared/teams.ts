import { reviewPolicySchema, type ReviewPolicy } from './team-reviews.js';
import { z } from 'zod';
import type { SessionMessageStatus } from './session-message.js';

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

export const teamResultAudienceSchema = z.enum(['leader', 'user']);
export type TeamResultAudience = z.infer<typeof teamResultAudienceSchema>;

const requestFields = {
  requestType: z.enum(['decision', 'acceptance']).optional(),
  acceptance: z.strictObject({ steps: text(2000), expected: text(2000) }).optional(),
};
const outcomeSchema = z.enum(['passed', 'issue']);
export type TeamAcceptance = z.infer<typeof requestFields.acceptance>;
function validRequest(input: {
  requestType?: string;
  acceptance?: TeamAcceptance;
  options?: string[];
  brief?: TeamDecisionBrief;
}) {
  return input.requestType === 'acceptance'
    ? !!input.acceptance && !input.options && !input.brief
    : !input.acceptance;
}

export const teamWaitingSchema = z
  .strictObject({
    ...requestFields,
    kind: z.enum(['user', 'other']),
    audience: teamResultAudienceSchema.optional(),
    target: text(200).optional(),
    reason: text(2000),
    options: z.array(text(300)).min(1).max(10).optional(),
    source: teamSourceSchema.optional(),
  })
  .refine(validRequest)
  .refine(
    (wait) =>
      !wait.requestType ||
      (wait.kind === 'user' &&
        wait.audience === 'user' &&
        (wait.requestType !== 'decision' || !!wait.options?.length)),
  )
  .refine((wait) => wait.kind === 'user' || (!!wait.target && !wait.options && !wait.audience));
// A member cannot attach or impersonate a leader's brief on updateTask.
const decisionBriefSchema = z.strictObject({
  context: text(1000),
  impact: text(1000),
  recommendation: text(1000),
});
export type TeamDecisionBrief = z.infer<typeof decisionBriefSchema>;
export type TeamWaiting = z.infer<typeof teamWaitingSchema> & {
  brief?: TeamDecisionBrief;
  requestVersion?: number;
};

/** Unrouted member questions and legacy waits remain available for leader review. */
export function isUserWaiting(waiting: TeamWaiting | null | undefined) {
  return waiting?.kind === 'user' && waiting.audience === 'user';
}

export const teamTaskStatusSchema = z.enum([
  'unassigned',
  'assigned',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
]);
export type TeamTaskStatus = z.infer<typeof teamTaskStatusSchema>;

const link = z
  .httpUrl()
  .max(2048)
  .refine((s) => {
    const url = URL.parse(s);
    return !!url && !url.username && !url.password;
  });
export const teamMemberRoleSchema = z.strictObject({
  threadId: id,
  role: text(100),
  responsibility: text(2000).optional(),
});
export type TeamMemberRole = z.infer<typeof teamMemberRoleSchema>;

export const teamMilestoneSchema = z.enum(['merged', 'published']);
export type TeamMilestone = z.infer<typeof teamMilestoneSchema>;
export const teamDependencySchema = z.strictObject({ taskId: id, milestone: teamMilestoneSchema });
export type TeamDependency = z.infer<typeof teamDependencySchema>;
export const teamEvidenceSchema = z.strictObject({
  milestone: teamMilestoneSchema,
  url: link,
  note: text(2000).optional(),
});
export type TeamEvidence = z.infer<typeof teamEvidenceSchema>;
export interface TeamDecision {
  /** Task version at the time the answer was recorded. Newest decision is last. */
  version: number;
  /** First public version of this request, shared by corrections. */
  requestVersion?: number;
  /** Original recipient, never inferred from a later assignment. */
  handlerThreadId?: string;
  /** Task version of the handler's explicit acknowledgement. */
  acceptedVersion?: number;
  question: string;
  requestType?: TeamWaiting['requestType'];
  acceptance?: TeamAcceptance;
  outcome?: z.infer<typeof outcomeSchema>;
  audience?: TeamResultAudience;
  answeredBy?: TeamActor;
  brief?: TeamDecisionBrief;
  options?: string[];
  source?: TeamSource;
  answer: string;
  reason?: string;
}
export interface TeamDispatchOutcome {
  status: SessionMessageStatus;
  turnId?: string;
}
export interface TeamDispatch extends TeamDispatchOutcome {
  operationId: string;
  decisionVersion?: number;
  assigneeThreadId: string;
  /** Only an explicit in_progress report from this assignee counts as acceptance. */
  accepted: boolean;
}

export interface TeamMember {
  threadId: string;
  projectId: string | null;
  title: string;
  available: boolean;
  resident?: boolean;
  startup?: import('./team-setup.js').MemberStartup;
  readiness?: import('./team-setup.js').TeamReadiness;
}
export const inboxStateSchema = z.enum([
  'pending',
  'claimed',
  'needs_info',
  'answered',
  'kept',
  'forwarded',
  'withdrawn',
]);
export type InboxState = z.infer<typeof inboxStateSchema>;
export interface InboxEvent {
  state: InboxState;
  actor: TeamActor;
  note?: string;
  resultVersion?: number;
  decisionVersion?: number;
  acceptance?: TeamAcceptance;
  brief?: TeamDecisionBrief;
}
export const teamEscalationSchema = z.strictObject({
  questionId: z.uuid(),
  reason: z.enum(['no_response', 'conflict', 'disagreement']),
  impact: text(1000),
  recommendation: text(1000),
});
export interface TeamInboxItem {
  escalation?: z.infer<typeof teamEscalationSchema> & { peerThreadId: string };
  id: string;
  version: number;
  kind: 'question' | 'collaboration' | 'result';
  state: InboxState;
  text: string;
  options?: string[] | null;
  source: TeamSource;
  /** The task's single current wait. Other requests retain independent identities. */
  current?: boolean;
  resultId?: string;
  resultVersion?: number;
  history: InboxEvent[];
}

const finalResultSchema = z.strictObject({ resultId: id, version });
export type TeamFinalResult = z.infer<typeof finalResultSchema> & { title: string };

export interface TeamTask {
  /** Exact public revision, independent of task completion and the read position. */
  finalResult?: TeamFinalResult;
  /** Full task details only. Never included in the personal brief. */
  inbox?: TeamInboxItem[];
  id: string;
  version: number;
  title: string;
  assigneeThreadId: string | null;
  status: TeamTaskStatus;
  nextStep: string;
  waiting: TeamWaiting | null;
  parentTaskId?: string;
  deliverable?: string;
  dependencies?: TeamDependency[];
  evidence?: TeamEvidence[];
  /** Unsatisfied edges even when their targets are outside the actor's task list. */
  unmetDependencies?: TeamDependency[];
  openChildCount?: number;
  decisions?: TeamDecision[];
  /** Latest answer awaits explicit confirmation by the assignee. */
  decisionPending?: boolean;
  /** ISO calendar date or timestamp with an explicit timezone. */
  deferredUntil?: string;
  dispatch?: TeamDispatch;
  source: TeamSource;
}
export interface TeamResultRevision {
  /** Missing only on legacy revisions. Only an explicit user revision enters the inbox. */
  audience?: TeamResultAudience;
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
  /** Present on the selected card only, even after a newer public revision. */
  finalVersion?: number;
  finalTitle?: string;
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
  autoReview?: boolean;
  reviewPolicy?: ReviewPolicy;
  /** Team metadata and membership only. */
  version: number;
  members: TeamMember[];
  memberRoles?: TeamMemberRole[];
  tasks: TeamTask[];
  results: TeamResult[];
}
export interface TeamsStatus {
  enabled: boolean;
  /** Instance change counter, starts at zero. */
  version: number;
  unreadCount: number;
  waitingCount: number;
  /** Only the selected leader's totals. Never includes message bodies or other team IDs. */
  inbox?: { threadId: string; waitingCount: number; unreadCount: number };
}
export interface TeamsSnapshot extends TeamsStatus {
  /** Only on a managed leader's automatic review turn. */
  reviewItemIds?: string[];
  reviewReadyTaskIds?: string[];
  teams: Team[];
}

export type TeamActor = { kind: 'user' } | { kind: 'agent'; threadId: string };

const roster = {
  name: text(100),
  leaderThreadId: id,
  autoReview: z.boolean().optional(),
  reviewPolicy: reviewPolicySchema.optional(),
  memberRoles: z
    .array(teamMemberRoleSchema)
    .max(101)
    .refine((roles) => new Set(roles.map((r) => r.threadId)).size === roles.length)
    .optional(),
  /** Omitted by older clients. Preserve retained memberships in that case. */
  residentThreadIds: z
    .array(id)
    .max(101)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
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

const details = {
  parentTaskId: id,
  deliverable: text(2000),
  deferredUntil: z.union([z.iso.date(), z.iso.datetime({ offset: true })]),
};
const collections = {
  dependencies: z
    .array(teamDependencySchema)
    .max(100)
    .refine(
      (edges) =>
        new Set(edges.map((e) => JSON.stringify([e.taskId, e.milestone]))).size === edges.length,
    )
    .optional(),
  evidence: z.array(teamEvidenceSchema).max(100).optional(),
};
const instructionRevision = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional();
const taskCommand = { requestKey, teamId: id, taskId: id, expectedVersion: version };
export const teamDispatchCommandSchema = z.strictObject({
  type: z.literal('dispatchTask'),
  instructionRevision,
  ...taskCommand,
});
export type TeamDispatchCommand = z.infer<typeof teamDispatchCommandSchema>;

export const inboxActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('claim') }),
  z.strictObject({ action: z.literal('request_info'), note: text(2000) }),
  z.strictObject({
    action: z.literal('answer'),
    answer: text(2000),
    reason: text(2000).optional(),
  }),
  z.strictObject({ action: z.literal('keep'), note: text(2000).optional() }),
  z
    .strictObject({
      action: z.literal('forward'),
      ...requestFields,
      brief: decisionBriefSchema.optional(),
      options: teamWaitingSchema.shape.options,
    })
    .refine(validRequest),
]);
export const submitRequestSchema = z
  .strictObject({
    type: z.literal('submitRequest'),
    requestKey,
    teamId: id,
    taskId: id,
    expectedTaskVersion: version,
    kind: z.enum(['question', 'collaboration']),
    escalation: teamEscalationSchema.optional(),
    text: text(2000),
    options: teamWaitingSchema.shape.options,
    itemId: id.optional(),
    expectedVersion: version.optional(),
  })
  .refine((c) => !!c.itemId === !!c.expectedVersion)
  .refine((c) => !c.escalation || (c.kind === 'collaboration' && !c.itemId));
export const handleInboxSchema = z.strictObject({
  type: z.literal('handleInbox'),
  ...taskCommand,
  itemId: id,
  expectedTeamVersion: version,
  expectedTaskVersion: version,
  resolution: inboxActionSchema,
});
export const managedTeamCreation = z.strictObject({
  type: z.literal('createManagedTeam'),
  requestKey,
  name: text(100),
  projectId: id,
  role: teamMemberRoleSchema.shape.role,
  responsibility: text(2000),
});
const memberChange = z
  .strictObject({
    type: z.literal('changeMember'),
    teamId: id,
    threadId: id,
    requestKey,
    action: z.enum(['add', 'remove', 'set_role', 'set_resident']),
    resident: z.boolean().optional(),
    role: teamMemberRoleSchema.shape.role.optional(),
    responsibility: text(2000).optional(),
    expectedVersion: version.optional(),
  })
  .refine(
    (c) =>
      (c.action === 'add' || !!c.expectedVersion) &&
      (c.action === 'set_resident'
        ? c.resident !== undefined
        : c.action === 'add' || c.resident === undefined) &&
      (c.action === 'remove' || c.action === 'set_resident'
        ? c.role === undefined && c.responsibility === undefined
        : !!c.role && !!c.responsibility),
  );

export const teamCommandSchema = z.discriminatedUnion('type', [
  submitRequestSchema,
  handleInboxSchema,
  managedTeamCreation,
  memberChange,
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
    instructionRevision,
    requestKey,
    teamId: id,
    title,
    assigneeThreadId: id.nullable(),
    nextStep: nextStep.optional(),
    parentTaskId: details.parentTaskId.optional(),
    deliverable: details.deliverable.optional(),
    deferredUntil: details.deferredUntil.optional(),
    ...collections,
    source: teamSourceSchema.optional(),
  }),
  z
    .strictObject({
      type: z.literal('updateTask'),
      ...taskCommand,
      parentTaskId: details.parentTaskId.nullish(),
      deliverable: details.deliverable.nullish(),
      deferredUntil: details.deferredUntil.nullish(),
      ...collections,
      title: title.optional(),
      assigneeThreadId: id.nullable().optional(),
      status: teamTaskStatusSchema.optional(),
      decisionVersion: version.optional(),
      agreement: z.strictObject({ questionId: z.uuid(), conclusion: text(1400) }).optional(),
      finalResult: finalResultSchema.nullish(),
      nextStep: nextStep.optional(),
      waiting: teamWaitingSchema.nullable().optional(),
    })
    .refine((c) =>
      [
        c.agreement,
        c.title,
        c.assigneeThreadId,
        c.status,
        c.nextStep,
        c.waiting,
        c.finalResult,
        c.parentTaskId,
        c.deliverable,
        c.deferredUntil,
        c.dependencies,
        c.evidence,
      ].some((v) => v !== undefined),
    ),
  z
    .strictObject({
      type: z.literal('setWaitingAudience'),
      ...requestFields,
      ...taskCommand,
      audience: teamResultAudienceSchema,
      brief: decisionBriefSchema.optional(),
    })
    .refine(validRequest)
    .refine((route) => route.audience === 'user' || (!route.brief && !route.requestType)),
  z.strictObject({
    type: z.literal('decideTask'),
    outcome: outcomeSchema.optional(),
    ...taskCommand,
    answer: text(2000),
    reason: text(2000).optional(),
  }),
  teamDispatchCommandSchema,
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
      audience: teamResultAudienceSchema.optional(),
      source: teamSourceSchema.optional(),
      url: link.optional(),
      filePath: text(4096).optional(),
    })
    .refine((c) => !!c.resultId === !!c.expectedVersion),
  z.strictObject({
    type: z.literal('setResultAudience'),
    requestKey,
    teamId: id,
    resultId: id,
    expectedVersion: version,
    audience: teamResultAudienceSchema,
  }),
  z.strictObject({ type: z.literal('markRead'), requestKey, teamId: id, resultId: id, version }),
]);
export type TeamCommand = z.infer<typeof teamCommandSchema>;

export interface TeamReceipt {
  type: TeamCommand['type'];
  requestKey: string;
  teamId?: string;
  taskId?: string;
  resultId?: string;
  itemId?: string;
  taskVersion?: number;
  teamVersion?: number;
  resultVersion?: number;
  /** Resource version, or the instance counter for setEnabled. */
  version: number;
  replayed: boolean;
  dispatch?: TeamDispatch;
}

export interface TeamDispatchReceipt extends TeamReceipt {
  type: 'dispatchTask';
  teamId: string;
  taskId: string;
  dispatch: TeamDispatch;
}
