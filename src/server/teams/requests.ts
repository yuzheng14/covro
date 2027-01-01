import type { TeamRequestReference } from '../../shared/team-pages.js';
import type { ApprovalReference, ThreadView } from '../../shared/types.js';
import { requestDigest } from '../db/operations.js';
import { pendingQuestionCatalog, type QuestionHistory } from '../pending-questions.js';

export type LiveRequest = Omit<TeamRequestReference, 'teamId' | 'taskId' | 'taskTitle'>;
export type ReadRequests = (
  members: ReadonlyMap<string, string | null>,
  approvals: ApprovalReference[],
) => LiveRequest[];

// Only use current, already-loaded evidence. Reading a brief must never resume a member,
// start history scans, acknowledge questions, or synthesize a user decision.
export function memberRequests(
  thread: ThreadView,
  epoch: string,
  approvals: ReadonlyMap<string, ApprovalReference>,
  questions: () => { tracking: ThreadView['questionTracking']; history?: QuestionHistory },
): LiveRequest[] {
  const result: LiveRequest[] = [];
  const origin = { threadId: thread.id, projectId: thread.projectId };
  for (const action of thread.actions) {
    if (
      action.status !== 'pending' ||
      !action.turnId ||
      action.threadId !== thread.id ||
      action.codexEpoch !== epoch
    )
      continue;
    const approval = approvals.get(action.actionId);
    if (!approval && !(action.kind === 'questions' && action.questions?.length)) continue;
    if (
      approval &&
      (approval.threadId !== thread.id ||
        approval.turnId !== action.turnId ||
        approval.rpcId !== action.rpcId)
    )
      continue;
    result.push({
      ...origin,
      turnId: action.turnId,
      target: { kind: 'action', id: action.actionId },
      kind: approval ? 'approval' : 'question',
      version: requestDigest(action),
      ...(approval && { approval }),
    });
  }
  if (!thread.turns.some((t) => t.items.some((i) => i.questions?.length))) return result;
  const { tracking, history } = questions();
  const { data } = pendingQuestionCatalog({ ...thread, questionTracking: tracking }, history);
  const open = new Map<string, string[]>();
  for (const row of data) {
    if (row.target.kind !== 'question' || row.state || !row.turnId) continue;
    const key = JSON.stringify([row.turnId, row.target.id]);
    const ids = open.get(key) ?? [];
    ids.push(row.id);
    open.set(key, ids);
  }
  for (const turn of thread.turns) {
    if (turn.threadId !== thread.id || turn.status === 'unknown') continue;
    for (const item of turn.items) {
      if (item.type !== 'agentMessage' || !item.questions?.length) continue;
      const ids = open.get(JSON.stringify([turn.id, item.id]));
      if (!ids) continue;
      result.push({
        ...origin,
        kind: 'question',
        turnId: turn.id,
        target: { kind: 'question', id: item.id },
        version: requestDigest([epoch, thread.id, turn.id, item.id, item.questions, ids]),
      });
    }
  }
  return result;
}
