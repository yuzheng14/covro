import { scopeKey } from '../../shared/workspace-scope';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import type { Operation } from '../../shared/types';
import { HttpError } from './api';
import { threadNameError } from '../../shared/thread-name';
import { readableError } from './utils';

const STORAGE_KEY = 'codex-web.operations.v1';
export type ThreadMutation = { projectId: string | null } & (
  { archived: boolean; title?: never } | { title: string; archived?: never }
);

function readMutation(kind: string, value?: ThreadMutation): ThreadMutation | undefined {
  if (!value || (value.projectId !== null && typeof value.projectId !== 'string')) return;
  if (kind === 'archive' && typeof value.archived === 'boolean')
    return { projectId: value.projectId, archived: value.archived };
  if (kind === 'rename' && typeof value.title === 'string' && !threadNameError(value.title))
    return { projectId: value.projectId, title: value.title };
}

export interface SavedOperation {
  browserMessage?: boolean;
  executionKnown?: boolean;
  /** A confirmed gateway receipt must not become a browser-only failure on reload. */
  gatewayOwned?: boolean;
  questionReply?: boolean;
  clientOperationId: string;
  kind: string;
  target: string;
  createdAt: number;
  status: Operation['status'];
  operation?: Operation;
  error?: string;
  recoveryError?: string;
  lookupError?: { message: string; missing: boolean; timedOut?: boolean; details?: string };
  projectId?: string;
  navigateToResult?: boolean;
  mutation?: ThreadMutation;
  /** Persist identities for receipt lookup after a reload, never question text. */
  questionSkipIds?: string[];
  /** Navigation when Fork was clicked, which can differ from its source row and project. */
  navigationSource?: { projectId: string; threadId: string | null };
  /** Human-readable ownership only; never store the submitted message or approval answer. */
  context?: { threadId: string; projectId: string | null; title: string };
}

// The submission belongs to the source session, while recovery opens the copy
// under its destination. Both identities survive a reload.
export function continuationTarget(entry: SavedOperation) {
  return entry.kind === 'fork' &&
    entry.context &&
    entry.projectId !== scopeKey(entry.context.projectId)
    ? entry.projectId
    : undefined;
}

function readQuestionSkipIds(kind: string, value: unknown): string[] | undefined {
  if (
    kind === 'dismissQuestions' &&
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((id) => typeof id === 'string')
  )
    return value;
}

function readContext(value: SavedOperation['context']): SavedOperation['context'] {
  if (
    value &&
    typeof value.threadId === 'string' &&
    (value.projectId === null || typeof value.projectId === 'string') &&
    typeof value.title === 'string'
  )
    return { threadId: value.threadId, projectId: value.projectId, title: value.title };
}

/** Action IDs and project IDs must never be interpreted as thread IDs. */
export function operationThreadId(entry: SavedOperation): string | undefined {
  return (
    entry.operation?.execution?.threadId ??
    entry.context?.threadId ??
    (!['create', 'resolve', 'reconcile', 'confirmCompatibility', 'saveModelDefaults'].includes(
      entry.kind,
    )
      ? entry.target
      : undefined)
  );
}

export function operationLookupError(problem: unknown): NonNullable<SavedOperation['lookupError']> {
  const missing =
    problem instanceof HttpError &&
    problem.status === 404 &&
    problem.problem.code === 'OPERATION_NOT_FOUND';
  return {
    missing,
    timedOut: problem instanceof Error && problem.name === 'TimeoutError',
    details: problem instanceof HttpError ? problem.problem.message : undefined,
    get message() {
      return displayMessage(
        missing
          ? t('errors:submission_cannot_be_confirmed_record_not_found_404')
          : t('errors:submission_cannot_be_confirmed', {
              v0: displayMessage(readableError(problem)),
            }),
      );
    },
  };
}

// A steer joins an existing turn. Its parent execution cannot confirm this submission.
export function isUnconfirmedSteer(entry: SavedOperation) {
  return entry.kind === 'steer' && entry.status === 'unknown' && !entry.operation;
}

/** A missing receipt is not a failed task. Only an explicit local decision can dismiss it. */
export function canDiscardMissingOperation(entry: SavedOperation) {
  return entry.lookupError?.missing === true && entry.status === 'unknown' && !entry.operation;
}

/** Persist operation identity and navigation intent, never prompts, answers or RPC credentials. */
export function readOperations(storage?: Pick<Storage, 'getItem'>): SavedOperation[] {
  try {
    const parsed: unknown = JSON.parse((storage ?? localStorage).getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is SavedOperation =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof entry.clientOperationId === 'string' &&
          typeof entry.target === 'string' &&
          typeof entry.kind === 'string' &&
          typeof entry.createdAt === 'number',
      )
      .map(
        ({
          clientOperationId,
          kind,
          target,
          createdAt,
          projectId,
          navigateToResult,
          navigationSource,
          mutation,
          questionSkipIds,
          questionReply,
          context,
        }) => ({
          clientOperationId,
          kind,
          target,
          createdAt,
          status: 'unknown',
          ...(readContext(context) ? { context: readContext(context) } : {}),
          ...(readMutation(kind, mutation) ? { mutation: readMutation(kind, mutation) } : {}),
          ...(questionReply === true ? { questionReply: true } : {}),
          ...(readQuestionSkipIds(kind, questionSkipIds) ? { questionSkipIds } : {}),
          ...((kind === 'fork' || kind === 'create') && typeof projectId === 'string'
            ? { projectId, navigateToResult: navigateToResult === true }
            : {}),
          ...(kind === 'fork' &&
          typeof navigationSource?.projectId === 'string' &&
          (navigationSource.threadId === null || typeof navigationSource.threadId === 'string')
            ? {
                navigationSource: {
                  projectId: navigationSource.projectId,
                  threadId: navigationSource.threadId,
                },
              }
            : {}),
        }),
      );
  } catch {
    return [];
  }
}

export function saveOperations(operations: SavedOperation[], storage?: Pick<Storage, 'setItem'>) {
  try {
    (storage ?? localStorage).setItem(
      STORAGE_KEY,
      JSON.stringify(
        operations
          .filter((entry) => !entry.browserMessage || entry.operation)
          .map(
            ({
              clientOperationId,
              kind,
              target,
              createdAt,
              projectId,
              navigateToResult,
              navigationSource,
              mutation,
              questionSkipIds,
              questionReply,
              context,
            }) => ({
              clientOperationId,
              kind,
              target,
              createdAt,
              ...(readContext(context) ? { context: readContext(context) } : {}),
              ...(kind === 'fork' || kind === 'create' ? { projectId, navigateToResult } : {}),
              ...(readMutation(kind, mutation) ? { mutation: readMutation(kind, mutation) } : {}),
              ...(questionReply === true ? { questionReply: true } : {}),
              ...(readQuestionSkipIds(kind, questionSkipIds) ? { questionSkipIds } : {}),
              ...(kind === 'fork' && navigationSource ? { navigationSource } : {}),
            }),
          ),
      ),
    );
    return true;
  } catch {
    return false;
  }
}

export function needsReconciliation(operation: SavedOperation) {
  if (operation.operation && isSettled(operation.operation)) return false;
  return (
    operation.status === 'unknown' ||
    (operation.operation?.execution !== undefined && !operation.operation.execution.ended)
  );
}

export function isSettled(operation: Operation) {
  return (
    Boolean(operation.reconciliation) ||
    (operation.status === 'unknown' && Boolean(operation.execution?.ended)) ||
    operation.status === 'failed' ||
    (operation.status === 'acknowledged' && (!operation.execution || operation.execution.ended))
  );
}

export function blocksTarget(entry: SavedOperation, target: string) {
  return (
    // Settings and question tracking receipts do not reserve thread execution.
    entry.kind !== 'liveSettings' &&
    entry.kind !== 'dismissQuestions' &&
    entry.target === target &&
    !entry.operation?.reconciliation &&
    !entry.operation?.execution?.ended &&
    ['accepted', 'dispatching', 'unknown'].includes(entry.status)
  );
}

/** A browser-only message identity says nothing about whether the gateway owns a turn.
 * Keep the stricter lock for non-message operations, question answers and real execution. */
export function blocksMessage(
  entry: SavedOperation,
  target: string,
  steering?: Operation['execution'],
) {
  // A live turn allows a follow-up even when the browser missed the start
  // receipt. Never infer delivery of any steer from the parent execution.
  if (
    steering?.turnId &&
    !steering.ended &&
    steering.threadId === target &&
    steering.operationId === entry.clientOperationId &&
    entry.kind === 'send' &&
    !entry.questionReply &&
    entry.status === 'unknown' &&
    !entry.operation
  )
    return false;
  if (
    entry.status === 'unknown' &&
    !entry.operation &&
    !entry.executionKnown &&
    !entry.gatewayOwned &&
    !entry.questionReply &&
    (entry.kind === 'send' ||
      entry.kind === 'steer' ||
      (entry.kind === 'create' && entry.browserMessage))
  )
    return false;
  return blocksTarget(entry, target);
}
