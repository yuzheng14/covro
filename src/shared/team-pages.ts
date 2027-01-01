import type { Team, TeamsStatus, TeamTask, TeamResult, TeamResultRevision } from './teams.js';
import type { ApprovalReference, AttentionTarget } from './types.js';

/** Browser-only, read-only locator. No command, answers or submission capability. */
export interface TeamRequestReference {
  teamId: string;
  taskId: string;
  taskTitle: string;
  kind: 'approval' | 'question';
  threadId: string;
  projectId: string | null;
  turnId: string;
  target: AttentionTarget;
  version: string;
  approval?: ApprovalReference;
}

export type TeamHeader = Omit<Team, 'tasks' | 'results'> & {
  activeAssignees?: string[];
  unreadCount: number;
  waitingCount: number;
};
export interface TeamPage<T> {
  items: T[];
  total: number;
  nextCursor?: string;
}
export type TeamIssue =
  | 'needsReview'
  | 'awaitLeader'
  | 'questions'
  | 'blocked'
  | 'dependencies'
  | 'deliveryFailed'
  | 'unknown'
  | 'reviewDue'
  | 'unavailable';
export type TeamFilter =
  | 'all'
  | 'questions'
  | 'checks'
  | 'ready'
  | 'deferred'
  | 'history'
  | 'pendingChanges'
  | 'active'
  | 'urgent'
  | 'blockers'
  | 'issues'
  | 'done'
  | 'cancelled'
  | 'waiting'
  | 'assigned'
  | 'in_progress'
  | 'blocked'
  | 'unassigned';
export type TeamCounts = Record<TeamFilter, number> & {
  /** Non-cancelled leaves and finished leaves. */
  total: number;
  unread: number;
  seen: number;
  deliveries: number;
  closedRoots: number;
  openRoots: number;
};
export type TeamPath = Pick<TeamTask, 'id' | 'title'>[];
export type TeamResultPreview = Pick<
  TeamResult,
  | 'id'
  | 'taskId'
  | 'version'
  | 'readVersion'
  | 'title'
  | 'source'
  | 'audience'
  | 'finalVersion'
  | 'finalTitle'
> & {
  path?: TeamPath;
  /** Bounded, user-facing preview in a single task only. */ excerpt?: string;
};
export interface TeamPreview {
  /** No inbox, decisions, deliverable, evidence, or dependency list. */
  task: TeamTask;
  issue?: TeamIssue;
  missingTitle?: string;
}
export interface TeamNode extends TeamPreview {
  path?: TeamPath;
  counts: TeamCounts;
  childCount: number;
  issueChildCount: number;
  closedChildCount: number;
  closed: boolean;
  unread: boolean;
  review: boolean;
  due: boolean;
  missingResult: boolean;
  /** First highlights in this subtree, only for overview pages. */
  question?: TeamPreview;
  blocker?: TeamPreview;
  latest?: TeamResultPreview;
  hasProgress?: boolean;
}
export type TeamNodePage = TeamPage<TeamNode>;
// GET /api/teams/overview?teamId=&today=YYYY-MM-DD&limit= (omit teamId to pick first)
export interface TeamOverview extends TeamsStatus {
  teams: TeamHeader[];
  teamId?: string;
  roots: TeamNodePage;
  counts: TeamCounts;
}
export interface TeamWindow {
  cursor?: string;
  limit?: number;
}
export interface TeamBranch extends TeamWindow {
  parentTaskId?: string;
  filter: 'open' | 'closed' | 'all' | 'issues' | 'overview';
}
export interface TeamProgressEntry {
  taskId: string;
  title: string;
  version: number;
  recordedAt: number;
  note: string;
}
export interface TeamPageRequests {
  progress: TeamWindow & { rootTaskId: string };
  children: { branches: TeamBranch[] };
  flat: TeamWindow & { filter: TeamFilter; rootTaskId?: string };
  path: { taskId: string };
  detail: { taskId: string };
  results: TeamWindow & { rootTaskId?: string; taskId?: string; filter: 'unread' | 'seen' | 'all' };
  revision: { resultId: string; resultVersion: number; leaderThreadId?: string };
  result: { resultId: string; leaderThreadId?: string };
  history: TeamWindow & { resultId: string; leaderThreadId?: string };
  brief: TeamWindow & { leaderThreadId: string };
}
export interface TeamPageData {
  progress: TeamPage<TeamProgressEntry>;
  children: { pages: TeamNodePage[] };
  flat: TeamNodePage;
  /** From root through target, inclusive. */
  path: { nodes: TeamNode[] };
  /** Includes decisions and collaboration, excludes results. */
  detail: { task: TeamTask; dependencies: TeamTask[] };
  results: TeamPage<TeamResultPreview>;
  revision: { revision: TeamResultRevision };
  /** Current body only. */
  result: { result: TeamResult; historyCount: number; taskVersion?: number };
  history: TeamPage<TeamResultRevision>;
  /** Tasks on this page are user questions and pending changes. Cards have no body. */
  brief: {
    teams: Team[];
    approvals: ApprovalReference[];
    requests?: TeamRequestReference[];
    nextCursor?: string;
    total: number;
  };
}
export type TeamPageKind = keyof TeamPageRequests;
// POST /api/teams/page. Read-only. Brief is scoped by leader instead of team.
export type TeamPageRequest<K extends TeamPageKind = TeamPageKind> = {
  [P in K]: { kind: P; today?: string } & (P extends 'brief'
    ? { version?: number }
    : { teamId: string; version: number }) &
    TeamPageRequests[P];
}[K];
export type TeamPageResponse<K extends TeamPageKind> = { version: number } & TeamPageData[K];
