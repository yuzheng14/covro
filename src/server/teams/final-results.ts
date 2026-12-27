import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { TeamFinalResult, TeamTask } from '../../shared/teams.js';
import type { TeamResultPreview } from '../../shared/team-pages.js';
import type { AppTransaction } from '../db/index.js';
import { teamTasks as t, teamResults as r, teamResultRevisions as v } from '../db/schema.js';

const head = alias(v, 'current_revision');

// A visible head alone does not grant access to the card's internal drafts.
// Check both revisions and task ownership on every projection as well as on write.
function publicRevisions(tx: AppTransaction) {
  return tx
    .select({
      taskId: t.id,
      resultId: r.id,
      version: v.version,
      title: sql<string>`json_extract(${v.body},'$.title')`,
    })
    .from(t)
    .innerJoin(r, eq(r.taskId, t.id))
    .innerJoin(
      head,
      and(eq(head.resultId, r.id), eq(head.version, r.version), eq(head.audience, 'user')),
    )
    .innerJoin(
      v,
      and(eq(v.resultId, r.id), eq(v.audience, 'user'), sql`${v.version} <= ${r.version}`),
    );
}

export function publicRevision(
  tx: AppTransaction,
  taskId: string,
  selection: Pick<TeamFinalResult, 'resultId' | 'version'>,
) {
  return publicRevisions(tx)
    .where(and(eq(t.id, taskId), eq(r.id, selection.resultId), eq(v.version, selection.version)))
    .get();
}

// Only select the title and identifiers for this page. Never return a stored
// pointer without resolving it against the current visibility of both versions.
export function attachFinalResults(
  tx: AppTransaction,
  tasks?: Map<string, TeamTask>,
  cards?: Map<string, TeamResultPreview>,
) {
  const ids = new Set(tasks?.keys());
  if (cards) for (const card of cards.values()) ids.add(card.taskId);
  if (!ids.size) return;
  const rows = publicRevisions(tx)
    .where(
      and(
        sql`${t.id} IN (SELECT value FROM json_each(${JSON.stringify([...ids])}))`,
        sql`${r.id}=json_extract(${t.finalResult},'$.resultId')`,
        sql`${v.version}=json_extract(${t.finalResult},'$.version')`,
      ),
    )
    .all();
  for (const { taskId, ...final } of rows) {
    const task = tasks?.get(taskId);
    if (task) task.finalResult = final;
    const card = cards?.get(final.resultId);
    if (card) {
      card.finalVersion = final.version;
      card.finalTitle = final.title;
    }
  }
}

// A later re-share must not silently restore a withdrawn selection.
export function withdrawFinal(tx: AppTransaction, taskId: string, resultId: string) {
  tx.update(t)
    .set({ finalResult: null, version: sql`${t.version}+1` })
    .where(and(eq(t.id, taskId), sql`json_extract(${t.finalResult},'$.resultId')=${resultId}`))
    .run();
}
