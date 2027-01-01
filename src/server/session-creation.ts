import { sql } from 'drizzle-orm';
import type { RuntimeSettings, SessionModelSelection } from '../shared/types.js';
import type { OperationStore } from './db/operations.js';

export interface SessionCreationResult {
  creationOperationId: string;
  promptOperationId: string;
  deferredTeamId?: string;
  requestedSettings?: SessionModelSelection;
  confirmedSettings?: Pick<RuntimeSettings, 'model' | 'reasoningEffort' | 'serviceTier'>;
  stage: 'creating' | 'created' | 'submitted';
  threadId?: string;
  turnId?: string;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** Child receipts remain authoritative even if the parent stopped before saving its result. */
export function sessionCreationResult(
  store: OperationStore,
  value: unknown,
): SessionCreationResult {
  const saved = record(value) as Partial<SessionCreationResult>;
  const creationOperationId = String(saved.creationOperationId ?? '');
  const promptOperationId = String(saved.promptOperationId ?? '');
  const creation = creationOperationId ? store.get(creationOperationId) : undefined;
  const prompt = promptOperationId ? store.get(promptOperationId) : undefined;
  const created = record(creation?.result);
  const submitted = record(prompt?.result);
  const threadId = typeof created.threadId === 'string' ? created.threadId : undefined;
  const turnId = typeof submitted.turnId === 'string' ? submitted.turnId : undefined;
  return {
    creationOperationId,
    promptOperationId,
    ...(saved.deferredTeamId ? { deferredTeamId: saved.deferredTeamId } : {}),
    ...(saved.requestedSettings ? { requestedSettings: saved.requestedSettings } : {}),
    ...(saved.confirmedSettings ? { confirmedSettings: saved.confirmedSettings } : {}),
    stage: turnId ? 'submitted' : threadId ? 'created' : 'creating',
    ...(threadId ? { threadId } : {}),
    ...(turnId ? { turnId } : {}),
  };
}

// A deferred thread has no prompt. Preserve the first handoff even after a
// gateway restart or a failed join, using the two existing creation receipts.
export const pendingMembers = sql`
    SELECT json_extract(p.result,'$.deferredTeamId') teamId, json_extract(c.result,'$.threadId') threadId
    FROM operations p JOIN operations c ON c.client_operation_id=json_extract(p.result,'$.creationOperationId')
    WHERE p.kind='session.create' AND json_extract(p.result,'$.deferredTeamId') IS NOT NULL
      AND c.kind='thread.create'
      AND NOT EXISTS(SELECT 1 FROM execution_markers e JOIN operations o ON o.client_operation_id=e.operation_id
        WHERE e.thread_id=json_extract(c.result,'$.threadId') AND o.state='acknowledged')`;

export function pendingMemberTeam(store: OperationStore, threadId: string) {
  return store.database.get<{ teamId: string }>(
    sql`SELECT teamId FROM (${pendingMembers}) WHERE threadId=${threadId}`,
  )?.teamId;
}
