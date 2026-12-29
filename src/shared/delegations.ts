import type { GuardianDenial } from './guardian-denials.js';
import type { ActionResolution, AsyncQuestion, PendingAction } from './types.js';

export interface DelegatedSession {
  creationId: string;
  threadId: string;
  projectId: string | null;
  title: string;
  /** Additional questions and retry decisions, excluding native approvals. */
  additionalCount?: number;
  unverified?: boolean;
}

export type DelegatedRequest = { version: string; turnId: string } & (
  | { kind: 'action'; action: PendingAction }
  | {
      kind: 'question';
      itemId: string;
      latestTurnId: string;
      questions: AsyncQuestion[];
      active: boolean;
    }
  | { kind: 'retry'; denial: GuardianDenial }
);

export interface DelegationInbox {
  sessions: DelegatedSession[];
  selected?: DelegatedSession;
  requests: DelegatedRequest[];
  unverified: boolean;
}

export type DelegatedDecision =
  | { kind: 'action'; resolution: ActionResolution }
  | { kind: 'question'; answers: string[] }
  | { kind: 'retry'; confirm: true };

export interface SubmitDelegatedDecision {
  clientOperationId: string;
  creationId: string;
  version: string;
  decision: DelegatedDecision;
}
