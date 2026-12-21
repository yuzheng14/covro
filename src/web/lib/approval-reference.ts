import type { ApprovalEntry, ApprovalReference } from '../../shared/types';

export function matchesApproval(
  ref: ApprovalReference,
  { threadId, projectId, action }: ApprovalEntry,
) {
  return (
    action.status === 'pending' &&
    ref.projectId === projectId &&
    ref.threadId === threadId &&
    ref.threadId === action.threadId &&
    ref.actionId === action.actionId &&
    ref.codexEpoch === action.codexEpoch &&
    ref.rpcId === action.rpcId &&
    ref.turnId === action.turnId &&
    ref.kind === action.kind
  );
}
