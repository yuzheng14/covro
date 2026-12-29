import { sql } from 'drizzle-orm';
import type { TeamCounts, TeamFilter, TeamHeader, TeamIssue } from '../../shared/team-pages.js';
import type { TeamTaskStatus, TeamDispatch } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { resultHeads } from './current-results.js';
import { terminal } from './store-graph.js';
import { changed, missing } from './page-window.js';

// Only the facts needed for rollups cross the SQLite boundary. In particular,
// don't read titles, wait text, evidence notes, or any revision bodies here.
interface Fact {
  id: string;
  parent: string | null;
  status: TeamTaskStatus;
  owner: string | null;
  deferred: string | null;
  kind: string | null;
  publicWait: number;
  next: number;
  progress: number;
  pending: number;
  latestUser: number;
  history: number;
  evidence: number;
  missing: number;
  delivery: TeamDispatch['status'] | null;
  accepted: number;
}
function facts(tx: AppTransaction, teamId: string) {
  return tx.all<Fact>(sql`
 SELECT t.id, t.parent_task_id parent, t.status, t.assignee_thread_id owner,
 t.deferred_until deferred, json_extract(t.waiting,'$.kind') kind,
 json_extract(t.waiting,'$.audience')='user' publicWait,
 length(trim(t.next_step, char(9,10,11,12,13,32,160,12288)))>0 AS "next",
 EXISTS(SELECT 1 FROM team_task_progress p WHERE p.task_id=t.id) progress,
 t.decision_pending pending,
 CASE WHEN t.decision_pending THEN
 (SELECT json_extract(d.body,'$.audience')='user' FROM team_decisions d WHERE d.task_id=t.id ORDER BY version DESC LIMIT 1) END latestUser,
 EXISTS(SELECT 1 FROM team_decisions d WHERE d.task_id=t.id AND json_extract(d.body,'$.audience')='user') history,
 json_array_length(t.evidence) evidence,
 EXISTS(SELECT 1 FROM json_each(t.dependencies) dep WHERE NOT EXISTS(
  SELECT 1 FROM team_tasks u, json_each(u.evidence) e
  WHERE u.id=json_extract(dep.value,'$.taskId') AND u.team_id=t.team_id
  AND u.status!='cancelled' AND json_extract(e.value,'$.milestone')=json_extract(dep.value,'$.milestone')
 )) missing,
 json_extract(t.dispatch,'$.status') delivery, json_extract(t.dispatch,'$.accepted') accepted
 FROM team_tasks t WHERE t.team_id=${teamId} ORDER BY t.rowid`);
}
export function emptyCounts(): TeamCounts {
  return {
    all: 0,
    questions: 0,
    checks: 0,
    ready: 0,
    deferred: 0,
    history: 0,
    pendingChanges: 0,
    active: 0,
    urgent: 0,
    blockers: 0,
    issues: 0,
    done: 0,
    cancelled: 0,
    waiting: 0,
    assigned: 0,
    in_progress: 0,
    blocked: 0,
    unassigned: 0,
    total: 0,
    unread: 0,
    seen: 0,
    deliveries: 0,
    closedRoots: 0,
    openRoots: 0,
  };
}
const metrics = Object.keys(emptyCounts()) as (keyof TeamCounts)[];
function add(a: TeamCounts, b: TeamCounts) {
  for (const key of metrics) a[key] += b[key];
}

export interface CardKey {
  id: string;
  taskId: string;
  audience: string | null;
  position: number;
  seen: number;
  unread: number;
  active: number;
  designated: number | null;
  rank: number;
}
export interface Node {
  row: Fact;
  children: Node[];
  closed: boolean;
  openChildCount: number;
  counts: TeamCounts;
  matches: Set<TeamFilter>;
  issue?: TeamIssue;
  review: boolean;
  due: boolean;
  missingResult: boolean;
  delivered: boolean;
  hasProgress: boolean;
  unread: boolean;
  question?: string;
  blocker?: string;
  latest?: CardKey;
  start: number;
  end: number;
}
function node(row: Fact): Node {
  return {
    row,
    children: [],
    closed: true,
    openChildCount: 0,
    counts: emptyCounts(),
    matches: new Set<TeamFilter>(),
    review: false,
    due: false,
    missingResult: false,
    delivered: false,
    hasProgress: !!row.progress,
    unread: false,
    start: 0,
    end: 0,
  };
}

// Keep the board's leaf metrics separate from its task-level follow-up filters.
// A completed leaf without a delivery belongs in checks, not in open roots.
function classify(n: Node, available: Set<string>, today: string, now: number) {
  const t = n.row;
  const active = !terminal(t.status);
  const internal = t.kind === 'user' && !t.publicWait;
  const ownerAvailable = !!t.owner && available.has(t.owner);
  const deferred = active && !!t.deferred;
  const due = (n.due = !!(
    deferred &&
    t.deferred &&
    (t.deferred.length === 10 ? t.deferred <= today : Date.parse(t.deferred) <= now)
  ));
  const review = (n.review = !!(
    t.missing &&
    t.status !== 'cancelled' &&
    ((t.status !== 'assigned' && t.status !== 'unassigned') ||
      (t.delivery && t.delivery !== 'failed'))
  ));
  const missingResult = (n.missingResult =
    t.status === 'done' && !n.children.length && !t.evidence && !n.delivered);
  const check =
    missingResult ||
    review ||
    due ||
    (active &&
      !deferred &&
      (t.kind ||
        t.missing ||
        (t.status !== 'unassigned' &&
          (!ownerAvailable || t.status === 'assigned' || !t.next || n.openChildCount))));
  function issue(): TeamIssue | undefined {
    if (!active) return review ? 'needsReview' : undefined;
    if (deferred && !due) return;
    if (internal) return 'awaitLeader';
    if (t.kind === 'user') return 'questions';
    if (t.status === 'blocked' || t.kind) return 'blocked';
    if (t.missing) return 'dependencies';
    if (!t.accepted && t.delivery === 'failed') return 'deliveryFailed';
    if (!t.accepted && t.delivery === 'unknown') return 'unknown';
    if (due) return 'reviewDue';
    // A plan may have no assignee. Only a selected, unavailable session needs attention.
    if (t.owner && !ownerAvailable) return 'unavailable';
  }
  n.issue = issue();
  n.closed = !(active || n.issue || t.publicWait);
  const match = n.matches;
  match.add('all');
  if (n.issue) {
    match.add('issues');
    if (n.issue === 'questions') {
      match.add('questions');
      n.question = t.id;
    } else {
      match.add('blockers');
      n.blocker = t.id;
    }
  }
  if (!internal) {
    if (active) match.add('active');
    if (deferred) match.add('deferred');
    if (check) match.add('checks');
    if (review || due) match.add('urgent');
  }
  if (t.history) match.add('history');
  if (t.status === 'assigned' && !t.kind && t.pending && t.latestUser) match.add('pendingChanges');
  if (
    t.status === 'assigned' &&
    ownerAvailable &&
    !deferred &&
    !t.kind &&
    !t.missing &&
    !t.accepted
  )
    match.add('ready');
  if (!n.children.length) {
    n.counts.total = Number(t.status !== 'cancelled');
    match.add(
      !active
        ? t.status
        : deferred && !due
          ? 'waiting'
          : t.publicWait
            ? 'blocked'
            : t.kind || deferred || t.missing
              ? 'waiting'
              : t.status,
    );
  }
  for (const key of match) n.counts[key] = 1;
}

function teamTree(
  tx: AppTransaction,
  teamId: string,
  available: Set<string>,
  today: string,
  now: number,
) {
  const byId = new Map(facts(tx, teamId).map((t) => [t.id, node(t)]));
  const roots: Node[] = [];
  const get = (id: string) => byId.get(id) ?? missing();
  for (const n of byId.values()) {
    if (!n.row.parent) {
      roots.push(n);
      continue;
    }
    const parent = get(n.row.parent);
    parent.children.push(n);
    if (!terminal(n.row.status)) parent.openChildCount++;
  }
  const cards = tx.all<CardKey>(
    sql`SELECT * FROM (${resultHeads(sql`t.team_id=${teamId}`)}) ORDER BY rank DESC`,
  );
  for (const card of cards) {
    const n = get(card.taskId);
    n.delivered = true;
    if (card.audience !== 'user') continue;
    n.counts.deliveries++;
    if (card.seen) n.counts.seen++;
    if (card.position !== 1) continue;
    n.latest = card;
    if (card.active && card.unread) {
      n.unread = true;
      n.counts.unread++;
    }
  }
  // Preorder gives every subtree a contiguous range even after a task
  // moves under a newer parent. Fold in reverse to avoid recursive walks.
  const order: Node[] = [];
  const stack = roots.toReversed();
  const dueIds: string[] = [];
  let expires = Infinity;
  while (stack.length) {
    const n = stack.pop()!;
    classify(n, available, today, now);
    if (n.due) dueIds.push(n.row.id);
    else if (n.row.deferred && n.row.deferred.length > 10 && !terminal(n.row.status)) {
      expires = Math.min(expires, Date.parse(n.row.deferred));
    }
    n.start = order.length;
    order.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  if (order.length !== byId.size) changed();
  const counts = emptyCounts();
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i]!;
    for (const c of n.children) {
      add(n.counts, c.counts);
      n.closed &&= c.closed;
      n.hasProgress ||= c.hasProgress;
      n.question ??= c.question;
      if (c.latest && (!n.latest || c.latest.rank > n.latest.rank)) n.latest = c.latest;
      if (
        c.blocker &&
        (!n.blocker || (get(n.blocker).issue !== 'blocked' && get(c.blocker).issue === 'blocked'))
      )
        n.blocker = c.blocker;
    }
    n.end = i + n.counts.all;
    if (!n.row.parent) {
      add(counts, n.counts);
      counts[n.closed ? 'closedRoots' : 'openRoots']++;
    }
  }
  return { get, roots, order, cards, counts, availability: [...available], dueIds, expires };
}

// Keep at most one scalar index per store. A read still has to verify the
// user, resolve the live directory and recheck the version inside SQLite.
// No roster, display text, session proofs or hydrated pages are cached.
export class BoardIndex {
  private entry?: { key: string; builtAt: number; tree: ReturnType<typeof teamTree> };

  read(tx: AppTransaction, team: TeamHeader, version: number, today: string) {
    const now = Date.now();
    const available = team.members.filter((m) => m.available).map((m) => m.threadId);
    const key = JSON.stringify([team.id, version, today, available]);
    const hit = this.entry;
    if (hit?.key === key && now >= hit.builtAt && now < hit.tree.expires) return hit.tree;
    const tree = teamTree(tx, team.id, new Set(available), today, now);
    this.entry = { key, builtAt: now, tree };
    return tree;
  }
}
