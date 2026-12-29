import { eq } from 'drizzle-orm';
import type { Logger } from '../../logging/logger.js';
import { SESSION_MESSAGE_MAX_LENGTH } from '../../shared/session-message.js';
import type {
  Team,
  TeamDecision,
  TeamDispatch,
  TeamDispatchOutcome,
  TeamTask,
} from '../../shared/teams.js';
import type { OperationStore } from '../db/operations.js';
import { pendingUserMessages } from '../db/schema.js';
import type { SessionMessageStore } from '../db/session-messages.js';

export type TeamCaller =
  | { kind: 'user'; assertCurrent?: () => void }
  | {
      kind: 'agent';
      threadId: string;
      turnId: string;
      callId: string;
      assertCurrent: (threadId: string) => void;
    };

export interface TeamDelivery {
  caller: TeamCaller;
  dispatch: TeamDispatch;
  message: string;
  assertCurrent(): void;
}

export interface TeamTransport {
  pendingTeam(threadId: string): string | undefined;
  send(delivery: TeamDelivery): Promise<TeamDispatchOutcome>;
  receipt(dispatch: TeamDispatch): TeamDispatchOutcome | undefined;
  logger: Logger;
}

function decisionLabel({ answeredBy, outcome }: TeamDecision) {
  if (outcome) return 'Manual verification from user (' + outcome + ')';
  if (answeredBy?.kind === 'user') return 'Decision from user';
  if (answeredBy?.kind === 'agent')
    return 'Decision from team leader (' + answeredBy.threadId + ')';
  return 'Decision (author unknown)';
}

// The fixed guidance, IDs, title and latest answer fit even at their schema limits.
// Only optional details can be shortened.
export function assignmentMessage(teamId: string, task: TeamTask, team?: Team): string {
  const decision = task.decisionPending && task.decisions?.at(-1);
  const required = [
    'Covro Teams · ' + task.title,
    'Check your current assignment with list_team_tasks before acting. Use update_team_task with in_progress to accept it.',
    'Find peers by responsibility in list_team_members. Ask via send_session_message with team scope. Record agreement in update_team_task after a reply. Escalate sustained silence, conflict or disagreement once via submit_team_request with impact and recommendation. Do not send routine questions directly to the user.',
    'Use the normal channels for permissions, secrets and approvals. A leader’s answer never grants user authorization.',
    'team_id: ' + teamId,
    'task_id: ' + task.id,
    ...(decision && decision.handlerThreadId
      ? [
          'Verify latest_decision before accepting. Include decision_version: ' +
            decision.version +
            ' with in_progress.',
        ]
      : []),
    ...(decision ? [decisionLabel(decision) + ': ' + decision.answer] : []),
  ].join('\n');
  const own = team?.memberRoles?.find((r) => r.threadId === task.assigneeThreadId);
  const peers = team?.memberRoles
    ?.filter((r) => r.threadId !== task.assigneeThreadId)
    .map((r) => r.role + ' (' + r.threadId + ')');
  const details =
    (own ? '\nRole: ' + own.role : '') +
    (team ? '\nLeader: ' + team.leaderThreadId : '') +
    (task.deliverable ? '\nDeliverable: ' + task.deliverable : '') +
    (peers?.length ? '\nCollaborators: ' + peers.join(', ') : '') +
    (task.nextStep ? '\nNext step: ' + task.nextStep : '');
  const remaining = SESSION_MESSAGE_MAX_LENGTH - required.length;
  if (details.length <= remaining) return required + details;
  return required + details.slice(0, remaining - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

// Read only the transport's durable evidence. Never call perform(), adopt a
// thread, confirm a pending message or replay the original operation here.
export function transportReceipt(
  store: OperationStore,
  messages: SessionMessageStore,
  dispatch: TeamDispatch,
): TeamDispatchOutcome | undefined {
  const { operationId, assigneeThreadId } = dispatch;
  const row = store.get(operationId);
  if (!row || row.target !== assigneeThreadId) return;
  if (row.kind === 'session.message') {
    const receipt = messages.receipt(operationId);
    if (receipt?.targetThreadId !== assigneeThreadId) return;
    return { status: receipt.status, turnId: receipt.turnId };
  }
  if (row.kind !== 'turn.start' && row.kind !== 'turn.steer') return;
  if (row.state === 'failed') return { status: 'failed' };
  const pending = store.database
    .select({ turnId: pendingUserMessages.turnId, status: pendingUserMessages.status })
    .from(pendingUserMessages)
    .where(eq(pendingUserMessages.id, operationId))
    .get();
  const result = row.result as { turnId?: string } | null;
  const turnId =
    result?.turnId ?? pending?.turnId ?? store.marker(operationId)?.turnId ?? undefined;
  if (row.state === 'unknown') return { status: 'unknown', turnId };
  if (row.state !== 'acknowledged') return { status: 'pending', turnId };
  if (!turnId) return { status: 'unknown' };
  if (row.kind === 'turn.start') return { status: 'delivered', turnId };
  return { status: pending?.status === 'unknown' ? 'unknown' : 'queued', turnId };
}

export function unsettled(dispatch: TeamDispatch) {
  return dispatch.status !== 'delivered' && dispatch.status !== 'failed';
}
