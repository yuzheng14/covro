import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { ApiError, ItemView, PendingUserMessage } from '../../shared/types.js';

/** Local tracking and durable claims for replies that may already have reached Codex. */
export const questionTracking = sqliteTable(
  'question_tracking',
  {
    threadId: text('thread_id').notNull(),
    questionId: text('question_id').notNull(),
    state: text('state', { enum: ['dismissed', 'submitting'] }).notNull(),
    operationId: text('operation_id').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.threadId, table.questionId] })],
);

export const questionActionHistory = sqliteTable(
  'question_action_history',
  {
    actionId: text('action_id').primaryKey(),
    threadId: text('thread_id').notNull(),
    action: text('action', { mode: 'json' })
      .$type<import('../../shared/types.js').PendingAction>()
      .notNull(),
  },
  (table) => [index('question_action_history_thread').on(table.threadId)],
);

export const operations = sqliteTable(
  'operations',
  {
    clientOperationId: text('client_operation_id').primaryKey(),
    kind: text('kind').notNull(),
    target: text('target').notNull(),
    projectId: text('project_id'),
    requestDigest: text('request_digest').notNull(),
    state: text('state', {
      enum: ['accepted', 'dispatching', 'acknowledged', 'failed', 'unknown'],
    }).notNull(),
    result: text('result', { mode: 'json' }).$type<unknown>(),
    error: text('error', { mode: 'json' }).$type<ApiError>(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    reconciledAt: integer('reconciled_at'),
    reconciliationDecision: text('reconciliation_decision'),
  },
  (table) => [
    check(
      'operations_state_check',
      sql`${table.state} in ('accepted', 'dispatching', 'acknowledged', 'failed', 'unknown')`,
    ),
    index('operations_state_idx').on(table.state),
  ],
);

export const executionMarkers = sqliteTable(
  'execution_markers',
  {
    operationId: text('operation_id')
      .primaryKey()
      .references(() => operations.clientOperationId),
    threadId: text('thread_id').notNull(),
    turnId: text('turn_id'),
    workspaceKey: text('workspace_key').notNull(),
    codexEpoch: text('codex_epoch').notNull(),
    state: text('state', { enum: ['active', 'unknown', 'terminal', 'reconciled'] }).notNull(),
    createdAt: integer('created_at').notNull(),
    endedAt: integer('ended_at'),
    reconciledAt: integer('reconciled_at'),
    reconciliationOperationId: text('reconciliation_operation_id').references(
      () => operations.clientOperationId,
    ),
  },
  (table) => [
    check(
      'execution_markers_state_check',
      sql`${table.state} in ('active', 'unknown', 'terminal', 'reconciled')`,
    ),
    uniqueIndex('execution_markers_active_thread')
      .on(table.threadId)
      .where(sql`${table.endedAt} is null`),
  ],
);

/** Durable attribution for native input items and the originating MCP tool call. */
export const sessionMessages = sqliteTable(
  'session_messages',
  {
    operationId: text('operation_id')
      .primaryKey()
      .references(() => operations.clientOperationId),
    kind: text('kind', { enum: ['agent'] }).notNull(),
    sourceThreadId: text('source_thread_id').notNull(),
    sourceTurnId: text('source_turn_id').notNull(),
    sourceCallId: text('source_call_id').notNull(),
    targetThreadId: text('target_thread_id').notNull(),
    body: text('body').notNull(),
    observedTurnId: text('observed_turn_id'),
  },
  (table) => [
    uniqueIndex('session_messages_source_call').on(table.sourceThreadId, table.sourceCallId),
    check('session_messages_kind_check', sql`${table.kind} = 'agent'`),
  ],
);

/** Temporary submission snapshots; native Codex history remains authoritative. */
export const pendingUserMessages = sqliteTable(
  'pending_user_messages',
  {
    id: text('id')
      .primaryKey()
      .references(() => operations.clientOperationId),
    threadId: text('thread_id').notNull(),
    turnId: text('turn_id'),
    item: text('item', { mode: 'json' }).$type<ItemView>().notNull(),
    status: text('status').$type<PendingUserMessage['status']>().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('pending_user_messages_thread_idx').on(table.threadId),
    check(
      'pending_user_messages_status_check',
      sql`${table.status} in ('submitting', 'submitted', 'unknown', 'failed')`,
    ),
  ],
);

export const threadLinks = sqliteTable('thread_links', {
  threadId: text('thread_id').primaryKey(),
  projectId: text('project_id'),
  cwd: text('cwd').notNull(),
  source: text('source').notNull(),
  managedEpoch: text('managed_epoch'),
  updatedAt: integer('updated_at').notNull(),
});

/** Allocations survive failed/unknown RPCs; names and archive state remain in Codex. */
export const sessionWorkspaces = sqliteTable('session_workspaces', {
  operationId: text('operation_id').primaryKey(),
  threadId: text('thread_id').unique(),
  rootPath: text('root_path').notNull(),
  canonicalRoot: text('canonical_root').notNull().unique(),
  createdAt: integer('created_at').notNull(),
});

export const preferences = sqliteTable('preferences', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
});

/** Locally observed turn totals; upstream turn history does not include token usage. */
export const turnUsage = sqliteTable(
  'turn_usage',
  {
    threadId: text('thread_id').notNull(),
    turnId: text('turn_id').notNull(),
    outputTokens: integer('output_tokens').notNull(),
  },
  (table) => [primaryKey({ columns: [table.threadId, table.turnId] })],
);

/** Total input + output tokens observed across a complete turn. Older rows remain unknown. */
export const turnTokenTotals = sqliteTable(
  'turn_token_totals',
  {
    threadId: text('thread_id').notNull(),
    turnId: text('turn_id').notNull(),
    totalTokens: integer('total_tokens').notNull(),
  },
  (table) => [primaryKey({ columns: [table.threadId, table.turnId] })],
);

export const turnCompletionReads = sqliteTable(
  'turn_completion_reads',
  {
    threadId: text('thread_id').notNull(),
    turnId: text('turn_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.threadId, table.turnId] })],
);

/** Removing a registration retains its identity and all existing thread links. */
export const projectRegistrations = sqliteTable('project_registrations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  path: text('path').notNull(),
  canonicalRoot: text('canonical_root'),
  removedAt: integer('removed_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Safe executor snapshots; never store repository URLs, raw output or credentials. */
export const backgroundTasks = sqliteTable('background_tasks', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  fingerprint: text('fingerprint').notNull(),
  snapshot: text('snapshot', { mode: 'json' }).$type<{ id: string }>(),
});

/** Covro-owned schedules. Turn contents and full run history remain in Codex. */
export const sessionLoops = sqliteTable(
  'session_loops',
  {
    id: text('id')
      .primaryKey()
      .references(() => operations.clientOperationId),
    threadId: text('thread_id').notNull(),
    workspaceKey: text('workspace_key').notNull(),
    settings: text('settings', { mode: 'json' })
      .$type<import('../../shared/types.js').Settings>()
      .notNull(),
    prompt: text('prompt').notNull(),
    mode: text('mode').$type<'fixed' | 'adaptive'>().notNull().default('fixed'),
    intervalMs: integer('interval_ms'),
    status: text('status')
      .$type<import('../../shared/session-loop.js').SessionLoopStatus>()
      .notNull(),
    reason: text('reason').$type<import('../../shared/session-loop.js').SessionLoopReason>(),
    version: integer('version').notNull().default(0),
    runs: integer('runs').notNull().default(0),
    nextRunAt: integer('next_run_at'),
    runVersion: integer('run_version'),
    lastDecision: text('last_decision', { mode: 'json' }).$type<
      import('../../shared/session-loop.js').SessionLoopDecision
    >(),
    lastStartedAt: integer('last_started_at'),
    lastResult:
      text('last_result').$type<import('../../shared/session-loop.js').SessionLoopResult>(),
    lastTurnId: text('last_turn_id'),
    lastOperationId: text('last_operation_id').references(() => operations.clientOperationId),
  },
  (table) => [
    index('session_loops_thread_idx').on(table.threadId),
    uniqueIndex('session_loops_run_idx').on(table.lastOperationId),
    index('session_loops_due_idx').on(table.status, table.nextRunAt),
  ],
);
