import { and, eq, inArray, sql } from 'drizzle-orm';
import type { TeamTask, TeamDependency } from '../../shared/teams.js';
import type { TeamResultPreview } from '../../shared/team-pages.js';
import type { AppTransaction } from '../db/index.js';
import {
  teamTasks as t,
  teamResults as r,
  teamResultRevisions as v,
  teamDecisions as d,
  teamInbox,
} from '../db/schema.js';
import { attachFinalResults } from './final-results.js';
import { missing } from './page-window.js';

// Bind one set even on long paths. All IDs here come from a scoped query.
export function keys(ids: Iterable<string>) {
  return sql`(SELECT value FROM json_each(${JSON.stringify([...ids])}))`;
}
export function taskRows(
  tx: AppTransaction,
  ids: Iterable<string>,
  mode: 'preview' | 'edit' | 'full',
) {
  const selected = keys(ids);
  const tasks = new Map<string, TeamTask>();
  const evidence =
    mode === 'full'
      ? t.evidence
      : mode === 'edit'
        ? sql<string>`(SELECT json_group_array(json_object('milestone',json_extract(value,'$.milestone'),'url','')) FROM json_each(${t.evidence}))`.mapWith(
            t.evidence,
          )
        : sql`NULL`.mapWith(t.evidence);
  for (const row of tx
    .select({
      id: t.id,
      title: t.title,
      version: t.version,
      status: t.status,
      assigneeThreadId: t.assigneeThreadId,
      nextStep: t.nextStep,
      source: t.source,
      waiting: t.waiting,
      parentTaskId: t.parentTaskId,
      decisionPending: t.decisionPending,
      dispatch: t.dispatch,
      deferredUntil: t.deferredUntil,
      deliverable: mode === 'full' ? t.deliverable : sql<null>`NULL`,
      evidence,
      dependencies: t.dependencies,
    })
    .from(t)
    .where(inArray(t.id, selected))
    .all()) {
    const {
      dispatch,
      decisionPending,
      deliverable,
      parentTaskId,
      deferredUntil,
      dependencies,
      evidence,
      ...required
    } = row;
    tasks.set(row.id, {
      ...required,
      ...(dispatch && { dispatch }),
      ...(decisionPending && { decisionPending }),
      ...(parentTaskId && { parentTaskId }),
      ...(deferredUntil && { deferredUntil }),
      ...(deliverable && { deliverable }),
      ...(mode !== 'preview' && dependencies?.length && { dependencies }),
      ...(evidence?.length && { evidence }),
    });
  }
  for (const edge of tx.all<TeamDependency & { id: string }>(sql`
   SELECT t.id,json_extract(dep.value,'$.taskId') taskId,json_extract(dep.value,'$.milestone') milestone
   FROM team_tasks t, json_each(t.dependencies) dep WHERE t.id IN ${selected}
   AND NOT EXISTS(SELECT 1 FROM team_tasks u, json_each(u.evidence) e
   WHERE u.id=json_extract(dep.value,'$.taskId') AND u.team_id=t.team_id AND u.status!='cancelled'
   AND json_extract(e.value,'$.milestone')=json_extract(dep.value,'$.milestone'))`)) {
    (tasks.get(edge.id)!.unmetDependencies ??= []).push({
      taskId: edge.taskId,
      milestone: edge.milestone,
    });
  }
  if (mode === 'full') {
    for (const { id, n } of tx.all<{ id: string; n: number }>(sql`
 SELECT parent_task_id id,count(*) n FROM team_tasks WHERE parent_task_id IN ${selected}
 AND status NOT IN ('done','cancelled') GROUP BY parent_task_id`))
      tasks.get(id)!.openChildCount = n;
  }
  attachFinalResults(tx, tasks);
  return tasks;
}

export function decisions(
  tx: AppTransaction,
  tasks: Map<string, TeamTask>,
  which: 'all' | 'user' | 'latest' | 'latestUser',
) {
  const latest = which === 'latest' || which === 'latestUser';
  for (const { taskId, version, body } of tx
    .select()
    .from(d)
    .where(
      and(
        inArray(d.taskId, keys(tasks.keys())),
        latest
          ? sql`${d.version}=(SELECT max(newest.version) FROM team_decisions newest WHERE newest.task_id=${d.taskId})`
          : undefined,
        which === 'user' || which === 'latestUser'
          ? sql`json_extract(${d.body},'$.audience')='user'`
          : undefined,
      ),
    )
    .orderBy(d.version)
    .all())
    (tasks.get(taskId)!.decisions ??= []).push({ ...body, version });
}

export function taskDetail(tx: AppTransaction, teamId: string, taskId: string) {
  if (
    !tx
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.id, taskId), eq(t.teamId, teamId)))
      .get()
  )
    missing();
  const tasks = taskRows(tx, [taskId], 'full');
  const task = tasks.get(taskId)!;
  decisions(tx, tasks, 'all');
  for (const { id, version, body, resultId } of tx
    .select()
    .from(teamInbox)
    .where(eq(teamInbox.taskId, taskId))
    .orderBy(sql`rowid`)
    .all())
    (task.inbox ??= []).push({ ...body, id, version, ...(resultId && { resultId }) });
  const dependencies = task.dependencies?.length
    ? [
        ...taskRows(
          tx,
          task.dependencies.map((edge) => edge.taskId),
          'full',
        ).values(),
      ]
    : [];
  return { task, dependencies };
}

export function previews(tx: AppTransaction, ids: Iterable<string>, taskExcerpts = false) {
  const cards = new Map<string, TeamResultPreview>();
  for (const row of tx
    .select({
      id: r.id,
      taskId: r.taskId,
      version: r.version,
      readVersion: r.readVersion,
      audience: v.audience,
      title: sql<string>`json_extract(${v.body},'$.title')`,
      ...(taskExcerpts && {
        excerpt: sql<string | null>`CASE WHEN ${v.audience}='user'
          THEN substr(json_extract(${v.body},'$.summary'),1,161) END`,
      }),
      source: sql<string>`json_extract(${v.body},'$.source')`.mapWith(t.source),
    })
    .from(r)
    .innerJoin(v, and(eq(r.id, v.resultId), eq(r.version, v.version)))
    .where(inArray(r.id, keys(ids)))
    .all()) {
    const { excerpt, ...card } = row;
    const chars = Array.from(excerpt ?? '');
    cards.set(row.id, {
      ...card,
      audience: row.audience ?? undefined,
      ...(excerpt && {
        excerpt: chars.length > 160 ? chars.slice(0, 160).join('') + '…' : excerpt,
      }),
    });
  }
  attachFinalResults(tx, undefined, cards);
  return cards;
}
