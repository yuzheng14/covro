import { and, desc, eq, sql, inArray, lt, count } from 'drizzle-orm';
import type {
  Team,
  TeamTask,
  TeamResult,
  TeamResultRevision,
  TeamsSnapshot,
} from '../../shared/teams.js';
import type { TeamPageRequest, TeamPageData } from '../../shared/team-pages.js';
import type { ApprovalReference } from '../../shared/types.js';
import type { AppTransaction } from '../db/index.js';
import { teamTasks as t, teamResults as r, teamResultRevisions as v } from '../db/schema.js';
import { pageWindow, missing } from './page-window.js';
import { currentResults, currentUnread } from './current-results.js';
import { attachFinalResults } from './final-results.js';
import { previews, keys, decisions } from './page-rows.js';

const publicWait = sql`t.status='blocked' AND json_extract(t.waiting,'$.kind')='user' AND json_extract(t.waiting,'$.audience')='user'`;
const pending = sql`t.status='assigned' AND t.decision_pending AND
 (SELECT json_extract(d.body,'$.audience')='user' FROM team_decisions d WHERE d.task_id=t.id ORDER BY version DESC LIMIT 1)`;
function publicCard(ids: string[]) {
  return sql`SELECT * FROM (${currentResults(sql`t.team_id IN ${keys(ids)}`)}) WHERE active OR designated IS NOT NULL`;
}

// Only a unique delivery on a task already visible to this brief can
// supply a label. Never pull an internal wait, task plan or prior answer.
function matching(tx: AppTransaction, teamIds: string[], refs: ApprovalReference[]) {
  if (!refs.length) return [];
  return tx
    .all<{ id: string }>(
      sql`SELECT t.id FROM team_tasks t
 WHERE t.team_id IN ${keys(teamIds)} AND json_extract(t.dispatch,'$.status')='delivered'
 AND json_extract(t.dispatch,'$.assigneeThreadId')=t.assignee_thread_id
 AND (t.assignee_thread_id,json_extract(t.dispatch,'$.turnId')) IN
 (SELECT json_extract(value,'$.threadId'), json_extract(value,'$.turnId') FROM json_each(${JSON.stringify(refs)}))
 AND ((${publicWait}) OR (${pending}) OR t.id IN (SELECT taskId FROM (${publicCard(teamIds)})))
 GROUP BY t.assignee_thread_id,json_extract(t.dispatch,'$.turnId') HAVING count(*)=1`,
    )
    .map((row) => row.id);
}

// The embedded decision list displays an owner's role. It never displays
// responsibilities. Keep roles stable when the browser appends another page.
function briefTasks(
  tx: AppTransaction,
  byId: Map<string, Team>,
  questions: Set<string>,
  answers: Set<string>,
  labels: Set<string>,
) {
  for (const { id, threadId, role } of tx.all<{ id: string; threadId: string; role: string }>(sql`
 SELECT DISTINCT m.team_id id,m.thread_id threadId,m.role
 FROM team_members m JOIN team_tasks t ON t.team_id=m.team_id AND t.assignee_thread_id=m.thread_id
 WHERE m.team_id IN ${keys(byId.keys())} AND m.role IS NOT NULL AND ((${publicWait}) OR (${pending}))`)) {
    (byId.get(id)!.memberRoles ??= []).push({ threadId, role });
  }
  const tasks = new Map<string, TeamTask>();
  for (const { teamId, waiting, dispatch, deferredUntil, ...row } of tx
    .select({
      teamId: t.teamId,
      id: t.id,
      title: t.title,
      source: t.source,
      version: t.version,
      status: t.status,
      deferredUntil: t.deferredUntil,
      assigneeThreadId: t.assigneeThreadId,
      waiting: sql`CASE WHEN ${t.id} IN ${keys(questions)} THEN ${t.waiting} END`.mapWith(
        t.waiting,
      ),
      dispatch:
        sql`CASE WHEN ${t.id} IN ${keys(labels)} AND json_extract(${t.dispatch},'$.status')='delivered' THEN ${t.dispatch} END`.mapWith(
          t.dispatch,
        ),
    })
    .from(t)
    .where(inArray(t.id, keys(new Set([...questions, ...answers, ...labels]))))
    .orderBy(sql`rowid`)
    .all()) {
    const task: TeamTask = {
      ...row,
      waiting,
      nextStep: '',
      ...(waiting && deferredUntil && { deferredUntil }),
      ...(answers.has(row.id) && { decisionPending: true }),
      ...(dispatch && { dispatch: { ...dispatch, operationId: '' } }),
    };
    if (answers.has(row.id)) tasks.set(row.id, task);
    else if (task.dispatch) delete task.dispatch.decisionVersion;
    byId.get(teamId)!.tasks.push(task);
  }
  decisions(tx, tasks, 'latestUser');
}

// Cached clients of GET /api/teams?leaderThreadId still expect user-visible
// result bodies. Select public heads and public versions before decoding JSON.
export function legacyBrief(tx: AppTransaction, byId: Map<string, Team>, view: TeamsSnapshot) {
  const scope = keys(byId.keys());
  const cards = new Map<string, TeamResult>();
  const labels = new Set<string>();
  for (const { teamId, card, revision } of tx
    .select({ teamId: t.teamId, card: r, revision: v })
    .from(r)
    .innerJoin(t, eq(r.taskId, t.id))
    .innerJoin(v, eq(v.resultId, r.id))
    .where(
      and(
        inArray(t.teamId, scope),
        eq(v.audience, 'user'),
        sql`${r.id} IN (SELECT id FROM (${publicCard([...byId.keys()])}))`,
      ),
    )
    .orderBy(desc(sql`${r}.rowid`), desc(v.version))
    .all()) {
    const body = { ...revision.body, audience: 'user' as const, version: revision.version };
    const latest = cards.get(card.id);
    if (latest) {
      latest.history.push(body);
      continue;
    }
    const result: TeamResult = { ...body, ...card, history: [] };
    cards.set(card.id, result);
    byId.get(teamId)!.results.push(result);

    labels.add(card.taskId);
  }
  const questions = new Set<string>();
  const answers = new Set<string>();
  for (const { id, status } of tx.all<{ id: string; status: string }>(sql`
 SELECT t.id,t.status FROM team_tasks t WHERE t.team_id IN ${scope} AND ((${publicWait}) OR (${pending}))`)) {
    (status === 'blocked' ? questions : answers).add(id);
    labels.add(id);
  }
  attachFinalResults(tx, undefined, cards);
  view.unreadCount = tx.get<{ n: number }>(currentUnread(sql`t.team_id IN ${scope}`))!.n;
  view.waitingCount = questions.size;
  briefTasks(tx, byId, questions, answers, labels);
}

export function briefPage(
  tx: AppTransaction,
  teams: Team[],
  input: TeamPageRequest<'brief'>,
  version: number,
  approvals: ApprovalReference[],
): TeamPageData['brief'] {
  const byId = new Map(teams.map((team) => [team.id, team]));
  const ids = [...byId.keys()];
  const scope = keys(ids);
  const { offset, limit, next } = pageWindow(input, ['brief', version, input.leaderThreadId]);
  const entries = sql`
 SELECT t.id,t.team_id teamId,CASE WHEN t.status='blocked' THEN 0 ELSE 1 END priority,t.rowid rank
 FROM team_tasks t WHERE t.team_id IN ${scope} AND ((${publicWait}) OR (${pending}))
 UNION ALL
 SELECT c.id,c.teamId,CASE WHEN c.fresh THEN 2 ELSE 3 END,-c.rank
 FROM (${publicCard(ids)}) c`;
  const total = tx.get<{ n: number }>(sql`SELECT count(*) n FROM (${entries})`)!.n;
  const page = tx.all<{ id: string; teamId: string; priority: number }>(
    sql`SELECT * FROM (${entries}) ORDER BY priority, rank LIMIT ${limit} OFFSET ${offset}`,
  );
  const questions = new Set(page.filter((e) => e.priority === 0).map((e) => e.id));
  const answers = new Set(page.filter((e) => e.priority === 1).map((e) => e.id));
  const labels = new Set(offset === 0 ? matching(tx, ids, approvals) : []);
  briefTasks(tx, byId, questions, answers, labels);
  const cards = previews(
    tx,
    page.filter((e) => e.priority >= 2).map((e) => e.id),
  );
  for (const e of page)
    if (e.priority >= 2)
      byId.get(e.teamId)!.results.push({ ...cards.get(e.id)!, summary: '', history: [] });
  return { teams, approvals, total, nextCursor: next(offset + limit < total) };
}

export function resultPage(
  tx: AppTransaction,
  input: TeamPageRequest<'result' | 'history' | 'revision'>,
): TeamPageData['result' | 'history' | 'revision'] {
  const { teamId, resultId, leaderThreadId } = input;
  const { card, taskVersion } =
    tx
      .select({ card: r, taskVersion: t.version })
      .from(r)
      .innerJoin(t, eq(t.id, r.taskId))
      .innerJoin(v, and(eq(v.resultId, r.id), eq(v.version, r.version)))
      .where(
        and(
          eq(t.teamId, teamId),
          eq(r.id, resultId),
          leaderThreadId ? eq(v.audience, 'user') : undefined,
        ),
      )
      .get() ?? missing();
  const scope = and(eq(v.resultId, resultId), leaderThreadId ? eq(v.audience, 'user') : undefined);
  const older = and(scope, lt(v.version, card.version));
  function revision({ body, version, audience }: typeof v.$inferSelect): TeamResultRevision {
    return { ...body, version, ...(audience && { audience }) };
  }
  function read(version: number) {
    if (version > card.version) missing();
    return revision(
      tx
        .select()
        .from(v)
        .where(and(scope, eq(v.version, version)))
        .get() ?? missing(),
    );
  }
  if (input.kind === 'revision') return { revision: read(input.resultVersion) };
  const total = tx.select({ n: count() }).from(v).where(older).get()!.n;
  if (input.kind === 'result') {
    const result: TeamResult = { ...read(card.version), ...card, history: [] };
    attachFinalResults(tx, undefined, new Map([[result.id, result]]));
    return { result, historyCount: total, ...(!leaderThreadId && { taskVersion }) };
  }
  const { offset, limit, next } = pageWindow(input, [
    'history',
    teamId,
    input.version,
    resultId,
    leaderThreadId,
  ]);
  const items = tx
    .select()
    .from(v)
    .where(older)
    .orderBy(desc(v.version))
    .limit(limit)
    .offset(offset)
    .all()
    .map(revision);
  return { items, total, nextCursor: next(offset + limit < total) };
}
