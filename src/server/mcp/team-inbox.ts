import { z } from 'zod';
import type { ManagedPage } from '../teams/store-managed.js';
import {
  inboxStateSchema,
  teamSourceSchema,
  type TeamInboxItem,
  type TeamTask,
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

function describe(item: TeamInboxItem, detail: boolean, task: TeamTask) {
  const { source, history } = item;
  const events = detail ? history : history.slice(-1);
  return {
    item_id: item.id,
    version: item.version,
    kind: item.kind,
    state: item.state,
    text: item.text,
    escalation: item.escalation && {
      peer_thread_id: item.escalation.peerThreadId,
      reason: item.escalation.reason,
      impact: item.escalation.impact,
      recommendation: item.escalation.recommendation,
    },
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
      acceptance: event.acceptance,
    })),
  };
}

export function listInbox(page: ManagedPage, input: z.infer<typeof inboxInput>) {
  return toolResult({
    automatic_batch: !!page.reviewItemIds,
    next_after_item_id: page.nextItemId,
    teams: page.teams.map((team) => ({
      team_id: team.id,
      name: team.name,
      team_version: team.version,
      auto_review: team.autoReview,
      tasks: team.tasks.map((task) => ({
        task_id: task.id,
        title: task.title,
        task_version: task.version,
        status: task.status,
        assignee_thread_id: task.assigneeThreadId,
        next_step: task.nextStep,
        decision_pending: task.decisionPending,
        delivery: task.dispatch?.status,
        accepted: task.dispatch?.accepted,
        items: task.inbox?.map((item) => describe(item, !!input.item_id, task)),
      })),
    })),
  });
}
