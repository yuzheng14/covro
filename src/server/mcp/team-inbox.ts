import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import {
  inboxStateSchema,
  teamSourceSchema,
  type TeamInboxItem,
  type TeamTask,
  type TeamsSnapshot,
} from '../../shared/teams.js';
import { toolResult } from './tools.js';

const id = teamSourceSchema.shape.threadId;
export const inboxInput = z.strictObject(
  {
    team_id: id.optional(),
    task_id: id.optional(),
    item_id: id
      .optional()
      .describe('Inspect one item, including its processing history, in any state.'),
    state: inboxStateSchema.optional().describe('Default: pending, claimed and needs_info.'),
    limit: z.int().min(1).max(25).optional(),
    after_item_id: id
      .optional()
      .describe('Continue after next_after_item_id from the previous page.'),
  },
  { error: 'Invalid Teams arguments' },
);

function groupBy<T, K>(rows: T[], key: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const id = key(row);
    const items = groups.get(id);
    if (items) items.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function describe(item: TeamInboxItem, detail: boolean, task: TeamTask) {
  const { source, history } = item;
  const events = detail ? history : history.slice(-1);
  return {
    item_id: item.id,
    version: item.version,
    kind: item.kind,
    state: item.state,
    text: item.text,
    options: item.options ?? undefined,
    current_wait: item.current,
    source_thread_id: source.threadId,
    source_turn_id: source.turnId,
    result_id: item.resultId,
    result_version: item.resultVersion,
    history: events.map((event) => ({
      state: event.state,
      actor: event.actor.kind,
      thread_id: event.actor.kind === 'agent' ? event.actor.threadId : undefined,
      note: event.note,
      result_version: event.resultVersion,
      decision_version: event.decisionVersion,
      answer:
        detail && event.decisionVersion
          ? task.decisions?.find((d) => d.version === event.decisionVersion)?.answer
          : undefined,
      brief: event.brief,
    })),
  };
}

export function listInbox(
  snapshot: TeamsSnapshot,
  input: z.infer<typeof inboxInput>,
  threadId: string,
) {
  if (!snapshot.enabled) throw new AppError('TEAMS_DISABLED', 'Teams is disabled', 403);
  const teams = snapshot.teams.filter(
    (t) => t.leaderThreadId === threadId && (!input.team_id || input.team_id === t.id),
  );
  if (!teams.length) throw new AppError('TEAM_FORBIDDEN', 'Leader access required', 403);
  const batch = snapshot.reviewItemIds && new Set(snapshot.reviewItemIds);
  // Resolve the cursor before filtering state. Claiming or closing the last row
  // of a page must never skip the first item of the next page.
  const rows = teams.flatMap((team) =>
    team.tasks
      .filter((task) => !input.task_id || task.id === input.task_id)
      .flatMap((task) => (task.inbox ?? []).map((item) => ({ team, task, item }))),
  );
  const after = input.after_item_id
    ? rows.findIndex((row) => row.item.id === input.after_item_id) + 1
    : 0;
  if (input.after_item_id && !after)
    throw new AppError('TEAM_VERSION_CONFLICT', 'Refresh the inbox.', 409);
  const limit = input.limit ?? 10;
  const page = rows
    .slice(after)
    .filter(
      ({ item }) =>
        (!batch || batch.has(item.id)) &&
        (!input.item_id || item.id === input.item_id) &&
        (input.state
          ? item.state === input.state
          : input.item_id || ['pending', 'claimed', 'needs_info'].includes(item.state)),
    );
  const visible = page.slice(0, limit);
  return toolResult({
    automatic_batch: !!batch,
    next_after_item_id: page.length > limit ? visible.at(-1)?.item.id : undefined,
    teams: Array.from(
      groupBy(visible, (row) => row.team),
      ([team, group]) => ({
        team_id: team.id,
        name: team.name,
        team_version: team.version,
        auto_review: team.autoReview,
        tasks: Array.from(
          groupBy(group, (row) => row.task),
          ([task, items]) => ({
            task_id: task.id,
            title: task.title,
            task_version: task.version,
            status: task.status,
            assignee_thread_id: task.assigneeThreadId,
            next_step: task.nextStep,
            decision_pending: task.decisionPending,
            delivery: task.dispatch?.status,
            accepted: task.dispatch?.accepted,
            items: items.map(({ item }) => describe(item, !!input.item_id, task)),
          }),
        ),
      }),
    ),
  });
}
