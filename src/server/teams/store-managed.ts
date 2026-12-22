import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import type { InboxState, TeamsSnapshot, TeamTask, TeamInboxItem } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import {
  teams,
  teamInbox,
  teamResults as r,
  teamResultRevisions as v,
  teamDecisions,
} from '../db/schema.js';
import { activeReview, markReadyTasks } from './review-store.js';
import { state, disabled, rosterRows } from './store-read.js';
import { keys, taskRows, decisions, previews } from './page-rows.js';
import { changed, pageWindow } from './page-window.js';

interface Filter {
  team_id?: string;
  task_id?: string;
  limit?: number;
}
type Tasks = Filter & { cursor?: string; result_id?: string };
type Inbox = Filter & { after_item_id?: string; item_id?: string; state?: InboxState };
export type ManagedQuery =
  { tool: 'list_team_tasks'; input: Tasks } | { tool: 'list_team_inbox'; input: Inbox };
export interface ManagedPage extends TeamsSnapshot {
  nextCursor?: string;
  nextItemId?: string;
}

export function managedPage(tx: AppTransaction, agent: string, q: ManagedQuery): ManagedPage {
  const current = state(tx);
  if (!current.enabled) disabled();
  const page: ManagedPage = { ...current, teams: [], unreadCount: 0, waitingCount: 0 };
  if (q.tool === 'list_team_tasks') assignments(tx, page, agent, q.input);
  else inbox(tx, page, agent, q.input);
  return page;
}

function assignments(tx: AppTransaction, page: ManagedPage, agent: string, input: Tasks) {
  const { team_id, task_id, result_id } = input;
  const { offset, limit, next } = pageWindow(input, [
    'tasks',
    agent,
    page.version,
    team_id,
    task_id,
    result_id,
  ]);
  // A leader can have a team without any tasks yet. Keep its roster
  // discoverable on an unfiltered read, with one position for an empty team.
  const rows = tx.all<{ team: string; id: string | null }>(sql`
 SELECT g.id team,t.id FROM teams g
 JOIN team_members m ON m.team_id=g.id AND m.thread_id=${agent}
 LEFT JOIN team_tasks t ON t.team_id=g.id AND (g.leader_thread_id=${agent} OR t.assignee_thread_id=${agent})
 WHERE ${team_id ? sql`g.id=${team_id}` : sql`1`}
 AND ${task_id ? sql`t.id=${task_id}` : sql`1`}
 AND ${result_id ? sql`t.id=(SELECT task_id FROM team_results WHERE id=${result_id})` : sql`1`}
 ORDER BY g.rowid,t.rowid LIMIT ${limit + 1} OFFSET ${offset}`);
  page.nextCursor = next(rows.length > limit);
  if (rows.length > limit) rows.pop();
  if (!rows.length) return;
  const roster = rosterRows(
    tx,
    inArray(teams.id, keys(new Set(rows.map((row) => row.team)))),
    agent,
  );
  page.teams = [...roster.values()];
  const tasks = taskRows(
    tx,
    rows.flatMap((row) => (row.id ? [row.id] : [])),
    'full',
  );
  const owners = new Map<string, string>();
  const mine: string[] = [];
  for (const { id, team } of rows) {
    if (!id) continue;
    const target = roster.get(team)!;
    target.tasks.push(tasks.get(id)!);
    owners.set(id, team);
    if (target.leaderThreadId !== agent) mine.push(id);
  }
  const batch = activeReview(tx, agent);
  if (batch) markReadyTasks(page, agent, batch);
  decisions(tx, tasks, 'latest');
  if (mine.length)
    loadInbox(
      tx,
      tasks,
      and(
        inArray(teamInbox.taskId, keys(mine)),
        sql`json_extract(${teamInbox.body},'$.source.threadId')=${agent} AND json_extract(${teamInbox.body},'$.state')='needs_info'`,
      )!,
      false,
    );
  const cards = tx
    .select({ id: r.id, taskId: r.taskId })
    .from(r)
    .where(and(inArray(r.taskId, keys(tasks.keys())), result_id ? eq(r.id, result_id) : undefined))
    .orderBy(desc(sql`rowid`))
    .all();
  const selected = previews(
    tx,
    cards.map((c) => c.id),
  );
  // Only an explicitly requested, authorized result reads a body.
  const body =
    result_id && selected.has(result_id)
      ? tx
          .select({ body: v.body })
          .from(v)
          .where(and(eq(v.resultId, result_id), eq(v.version, selected.get(result_id)!.version)))
          .get()?.body
      : undefined;
  for (const card of cards) {
    const team = roster.get(owners.get(card.taskId)!)!;
    team.results.push({ summary: '', ...body, ...selected.get(card.id)!, history: [] });
  }
}

function loadInbox(tx: AppTransaction, tasks: Map<string, TeamTask>, where: SQL, detail: boolean) {
  const linked = new Set<number>();
  for (const { taskId, id, version, resultId, body } of tx
    .select({
      id: teamInbox.id,
      taskId: teamInbox.taskId,
      version: teamInbox.version,
      resultId: teamInbox.resultId,
      body: detail
        ? teamInbox.body
        : sql`json_set(${teamInbox.body},'$.history',CASE WHEN json_array_length(${teamInbox.body},'$.history')>0 THEN json_array(json_extract(${teamInbox.body},'$.history[#-1]')) ELSE json_array() END)`.mapWith(
            teamInbox.body,
          ),
    })
    .from(teamInbox)
    .where(where)
    .orderBy(sql`rowid`)
    .all()) {
    const item: TeamInboxItem = { ...body, id, version, ...(resultId && { resultId }) };
    (tasks.get(taskId)!.inbox ??= []).push(item);
    if (detail)
      for (const event of item.history)
        if (event.decisionVersion) linked.add(event.decisionVersion);
  }
  if (linked.size)
    for (const { taskId, version, body } of tx
      .select()
      .from(teamDecisions)
      .where(
        and(
          inArray(teamDecisions.taskId, keys(tasks.keys())),
          inArray(teamDecisions.version, [...linked]),
        ),
      )
      .all())
      (tasks.get(taskId)!.decisions ??= []).push({ ...body, version });
}

function inbox(tx: AppTransaction, page: ManagedPage, agent: string, input: Inbox) {
  const { team_id, task_id, item_id, after_item_id, state, limit = 10 } = input;
  const scope = and(eq(teams.leaderThreadId, agent), team_id ? eq(teams.id, team_id) : undefined);
  if (!tx.select({ id: teams.id }).from(teams).where(scope).get())
    throw new AppError('TEAM_FORBIDDEN', 'Leader access required', 403);
  const batch = activeReview(tx, agent);
  const from = sql`FROM team_inbox i JOIN team_tasks t ON t.id=i.task_id JOIN teams g ON g.id=t.team_id
 WHERE g.leader_thread_id=${agent}
 AND ${team_id ? sql`g.id=${team_id}` : sql`1`}
 AND ${task_id ? sql`t.id=${task_id}` : sql`1`}`;
  // Keep the established team / task / item order. Resolve the anchor
  // before applying state or ticket freshness, even if it just closed.
  const anchor = after_item_id
    ? (tx.get<{ g: number; t: number; i: number }>(sql`
 SELECT g.rowid g,t.rowid t,i.rowid i ${from} AND i.id=${after_item_id}`) ?? changed())
    : undefined;
  const tail = anchor
    ? sql`(g.rowid,t.rowid,i.rowid)>(${anchor.g},${anchor.t},${anchor.i})`
    : sql`1`;
  const fresh = batch
    ? sql`g.auto_review=1 AND EXISTS(SELECT 1 FROM json_each(${JSON.stringify([...batch.values()])}) ticket
 WHERE json_extract(ticket.value,'$.id')=i.id AND json_extract(ticket.value,'$.teamVersion')=g.version
 AND (json_extract(ticket.value,'$.version')=i.version OR
 (json_extract(ticket.value,'$.version')+1=i.version AND json_extract(i.body,'$.state')='claimed')))`
    : sql`1`;
  const states = state
    ? sql`json_extract(i.body,'$.state')=${state}`
    : item_id
      ? sql`1`
      : sql`json_extract(i.body,'$.state') IN ('pending','claimed','needs_info')`;
  const rows = tx.all<{ team: string; task: string; id: string }>(sql`
 SELECT g.id team,t.id task,i.id ${from} AND ${tail} AND ${fresh} AND ${states}
 AND ${item_id ? sql`i.id=${item_id}` : sql`1`}
 ORDER BY g.rowid,t.rowid,i.rowid LIMIT ${limit + 1}`);
  if (rows.length > limit) {
    rows.pop();
    page.nextItemId = rows.at(-1)!.id;
  }
  if (batch) page.reviewItemIds = rows.map((row) => row.id);
  if (!rows.length) return;
  const roster = rosterRows(
    tx,
    inArray(teams.id, keys(new Set(rows.map((row) => row.team)))),
    agent,
  );
  page.teams = [...roster.values()];
  const selected = new Map(rows.map((r) => [r.task, r.team]));
  const tasks = taskRows(tx, selected.keys(), 'preview');
  for (const [id, team] of selected) roster.get(team)!.tasks.push(tasks.get(id)!);
  loadInbox(tx, tasks, inArray(teamInbox.id, keys(rows.map((row) => row.id))), !!item_id);
}
