import { sql, inArray } from 'drizzle-orm';
import type {
  TeamHeader,
  TeamProgressEntry,
  TeamNode,
  TeamBranch,
  TeamPageRequest,
  TeamPage,
  TeamWindow,
  TeamPreview,
  TeamPath,
} from '../../shared/team-pages.js';
import type { AppTransaction } from '../db/index.js';
import { teamTasks as t } from '../db/schema.js';
import type { BoardIndex, Node } from './page-tree.js';
import { keys, taskRows, decisions, previews } from './page-rows.js';
import { currentResults } from './current-results.js';
import { pageWindow } from './page-window.js';

type BoardRequest = TeamPageRequest<'children' | 'flat' | 'results' | 'path' | 'progress'>;
export function boardPage(
  tx: AppTransaction,
  index: BoardIndex,
  team: TeamHeader,
  input: BoardRequest,
) {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const tree = index.read(tx, team, input.version, today);
  const { get, roots, order, counts } = tree;
  const scope = [input.teamId, input.version, today, tree.availability, tree.dueIds];
  function take<T>(rows: T[], window: TeamWindow, query: unknown): TeamPage<T> {
    const { offset, limit, next } = pageWindow(window, [scope, query]);
    return {
      items: rows.slice(offset, offset + limit),
      total: rows.length,
      nextCursor: next(offset + limit < rows.length),
    };
  }
  function ancestors(id: string) {
    const path = [get(id)];
    for (let n = path[0]!; n.row.parent;) {
      n = get(n.row.parent);
      path.push(n);
    }
    return path.reverse();
  }
  function paths(ids: string[]) {
    const rows = new Map(ids.map((id) => [id, ancestors(id).map((n) => n.row.id)]));
    const titles = new Map(
      tx
        .select({ id: t.id, title: t.title })
        .from(t)
        .where(inArray(t.id, keys(new Set(Array.from(rows.values()).flat()))))
        .all()
        .map((r) => [r.id, r.title]),
    );
    return (id: string): TeamPath =>
      rows.get(id)!.map((key) => ({ id: key, title: titles.get(key)! }));
  }
  if (input.kind === 'progress') {
    const parent = get(input.rootTaskId);
    const { offset, limit, next } = pageWindow(input, [scope, 'progress', input.rootTaskId]);
    const tasks = keys(order.slice(parent.start, parent.end).map((n) => n.row.id));
    const { total } = tx.get<{ total: number }>(
      sql`SELECT count(*) total FROM team_task_progress WHERE task_id IN ${tasks}`,
    )!;
    const items =
      tx.all<TeamProgressEntry>(sql`SELECT p.task_id taskId, t.title, p.version, p.recorded_at recordedAt, p.note
      FROM team_task_progress p JOIN team_tasks t ON t.id=p.task_id
      WHERE p.task_id IN ${tasks} AND t.team_id=${team.id}
      ORDER BY p.recorded_at DESC, p.rowid DESC LIMIT ${limit} OFFSET ${offset}`);
    return { counts, data: { items, total, nextCursor: next(offset + limit < total) } };
  }
  const root = 'rootTaskId' in input && input.rootTaskId ? get(input.rootTaskId) : undefined;
  if (input.kind === 'results') {
    if (input.taskId) get(input.taskId);
    const rows = tree.cards.filter((c) => {
      if (input.taskId && c.taskId !== input.taskId) return false;
      if (root && (get(c.taskId).start < root.start || get(c.taskId).start >= root.end))
        return false;
      if (input.taskId && input.filter === 'all') return true;
      return (
        c.audience === 'user' &&
        (input.filter === 'all' ||
          (input.filter === 'seen' ? !!c.seen : c.position === 1 && !!c.active && !!c.unread))
      );
    });
    // Surface personal results before internal material, even when a task spans pages.
    if (input.taskId)
      rows.sort((a, b) => Number(b.audience === 'user') - Number(a.audience === 'user'));
    const page = take(rows, input, ['results', input.filter, input.taskId, input.rootTaskId]);
    const cards = previews(
      tx,
      page.items.map((c) => c.id),
      !!input.taskId,
    );
    const path = paths(page.items.map((c) => c.taskId));
    return {
      counts,
      data: {
        ...page,
        items: page.items.map((c) => ({ ...cards.get(c.id)!, path: path(c.taskId) })),
      },
    };
  }
  function branch(b: TeamBranch) {
    const children = b.parentTaskId ? get(b.parentTaskId).children : roots;
    const rows =
      b.filter === 'all'
        ? children
        : children.filter((n) =>
            b.filter === 'issues'
              ? n.counts.issues > 0
              : b.filter === 'closed'
                ? n.closed
                : !n.closed,
          );
    const priority = (n: Node) => (n.question ? 0 : n.blocker ? 1 : 2);
    if (b.filter === 'overview') rows.sort((a, b) => priority(a) - priority(b));
    return {
      ...take(rows, b, ['children', b.parentTaskId, b.filter]),
      highlights: b.filter === 'overview' || b.filter === 'closed',
    };
  }
  function batches(q: Exclude<BoardRequest, { kind: 'results' | 'progress' }>) {
    if (q.kind === 'children') return q.branches.map(branch);
    if (q.kind === 'path') {
      const items = ancestors(q.taskId);
      return [{ items, total: items.length, highlights: false }];
    }
    const rows = (root ? order.slice(root.start, root.end) : order).filter((n) =>
      n.matches.has(q.filter),
    );
    if (q.filter === 'checks' || q.filter === 'urgent')
      rows.sort((a, b) => Number(b.review) - Number(a.review) || Number(b.due) - Number(a.due));
    if (q.filter === 'blockers')
      rows.sort((a, b) => Number(b.issue === 'blocked') - Number(a.issue === 'blocked'));
    return [{ ...take(rows, q, ['flat', q.filter, q.rootTaskId]), highlights: false }];
  }
  const batchesToLoad = batches(input);
  const ids = new Set<string>();
  const resultIds = new Set<string>();
  for (const { items, highlights } of batchesToLoad)
    for (const n of items) {
      ids.add(n.row.id);
      if (!highlights) continue;
      if (n.question) ids.add(n.question);
      if (n.blocker) ids.add(n.blocker);
      if (n.latest) resultIds.add(n.latest.id);
    }
  const filter = input.kind === 'flat' ? input.filter : undefined;
  const tasks = taskRows(tx, ids, filter === 'all' ? 'edit' : 'preview');
  if (filter === 'history') {
    decisions(tx, tasks, 'user');
    // A newer internal response must never make the last public answer editable again.
    for (const task of tasks.values())
      if (!get(task.id).row.latestUser) delete task.decisionPending;
  } else if (
    filter &&
    ['pendingChanges', 'checks', 'ready', 'active', 'deferred', 'urgent'].includes(filter)
  )
    decisions(tx, new Map([...tasks].filter(([, task]) => task.decisionPending)), 'latestUser');
  const cards = previews(tx, resultIds);
  const path = filter ? paths([...ids]) : undefined;
  const missingIds = new Set(
    [...tasks.values()].flatMap((task) => task.unmetDependencies?.map((e) => e.taskId) ?? []),
  );
  const titles = new Map(
    tx
      .select({ id: t.id, title: t.title })
      .from(t)
      .where(inArray(t.id, keys(missingIds)))
      .all()
      .map((row) => [row.id, row.title]),
  );
  function preview(id: string): TeamPreview {
    const n = get(id);
    const task = tasks.get(id)!;
    if (n.openChildCount) task.openChildCount = n.openChildCount;
    const edge = task.unmetDependencies?.[0];
    return { task, issue: n.issue, missingTitle: edge && titles.get(edge.taskId) };
  }
  const pages = batchesToLoad.map(({ items, highlights, ...rest }) => ({
    ...rest,
    items: items.map((n): TeamNode => ({
      ...preview(n.row.id),
      path: path?.(n.row.id),
      counts: n.counts,
      closed: n.closed,
      childCount: n.children.length,
      issueChildCount: n.children.filter((c) => c.counts.issues).length,
      closedChildCount: n.children.filter((c) => c.closed).length,
      unread: n.unread,
      hasProgress: n.hasProgress || undefined,
      review: n.review,
      due: n.due,
      missingResult: n.missingResult,
      question: highlights && n.question ? preview(n.question) : undefined,
      blocker: highlights && n.blocker ? preview(n.blocker) : undefined,
      latest: highlights && n.latest ? cards.get(n.latest.id) : undefined,
    })),
  }));
  return {
    counts,
    data:
      input.kind === 'path'
        ? { nodes: pages[0]!.items }
        : input.kind === 'flat'
          ? pages[0]!
          : { pages },
  };
}

export function headerCounts(tx: AppTransaction, teams: TeamHeader[]) {
  const byId = new Map(teams.map((t) => [t.id, t]));
  for (const row of tx.all<{ id: string; owner: string | null; waiting: number }>(sql`
 SELECT team_id id,assignee_thread_id owner,count(*) FILTER (WHERE status='blocked'
 AND json_extract(waiting,'$.kind')='user' AND json_extract(waiting,'$.audience')='user') waiting
 FROM team_tasks GROUP BY team_id,assignee_thread_id`)) {
    const head = byId.get(row.id)!;
    head.waitingCount += row.waiting;
    if (row.owner) (head.activeAssignees ??= []).push(row.owner);
  }
  for (const row of tx.all<{
    id: string;
    n: number;
  }>(sql`SELECT teamId id,count(*) n FROM (${currentResults()}) WHERE fresh GROUP BY teamId`))
    byId.get(row.id)!.unreadCount = row.n;
}
