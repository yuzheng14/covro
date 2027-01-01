import { managedPage, type ManagedPage, type ManagedQuery } from './store-managed.js';
import { TeamPages } from './store-pages.js';
import { and, eq } from 'drizzle-orm';
import { errorFields } from '../../logging/fields.js';
import { nullLogger, type Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { teamCommandSchema } from '../../shared/teams.js';
import type { AppDatabase } from '../db/index.js';
import { requestDigest } from '../db/operations.js';
import { teamMembers, teamReceipts, teamsState } from '../db/schema.js';
import { readyReviews } from './review-ready.js';
import { reviewReport } from './review-policy.js';
import type { ReviewReport } from '../../shared/team-reviews.js';
import { reviewMutation, type ReviewJob } from './review-store.js';
import { authorizeInbox, syncInbox } from './store-inbox.js';
import { dispatchTask, type DispatchAction } from './store-dispatch.js';
import {
  authorize,
  dispatchTarget,
  invalid,
  type Mutation,
  type TeamReportAnchor,
} from './store-commands.js';
import { disabled, memberships, snapshot, state, status } from './store-read.js';
import type {
  TeamActor,
  TeamCommand,
  TeamDispatchCommand,
  TeamDispatchOutcome,
  TeamDispatchReceipt,
  TeamMember,
  TeamReceipt,
  TeamsSnapshot,
  TeamsStatus,
} from '../../shared/teams.js';

/** Synchronous boundary. Gateway resolves real threads and filters links before returning data. */
export interface TeamDispatchRepository {
  /** Only a fresh reservation (replayed=false) permits one submission with dispatch.operationId.
   * Supply current identities for the assignee and any agent caller to all three methods. */
  reserveDispatch(
    actor: TeamActor,
    command: TeamDispatchCommand,
    members: readonly TeamMember[],
  ): TeamDispatchReceipt;
  /** Inspect this exact request without reserving or submitting. */
  readDispatch(
    actor: TeamActor,
    command: TeamDispatchCommand,
    members: readonly TeamMember[],
  ): TeamDispatchReceipt | undefined;
  /** Record transport state for a live reservation. Never implies acceptance. */
  finishDispatch(
    actor: TeamActor,
    command: TeamDispatchCommand,
    members: readonly TeamMember[],
    outcome: TeamDispatchOutcome,
  ): TeamDispatchReceipt;
}

export interface TeamRepository extends TeamDispatchRepository {
  memberships(agent: string, teamId?: string): TeamsSnapshot;
  setup(threadId: string): TeamsSnapshot;
  managedPage(agent: string, q: ManagedQuery): ManagedPage;
  readonly pages: TeamPages;
  protectsSession(threadId: string): boolean;
  version(): number;
  status(threadId?: string): TeamsStatus;
  reviews(teamId: string, history: boolean): ReviewReport;
  /** Stored identities only. Fill titles and availability from the live directory. */
  read(actor: TeamActor, leaderThreadId?: string): TeamsSnapshot;
  /** Supply verified identities for the actor, roster, assignments and explicit sources. */
  execute(
    actor: TeamActor,
    command: TeamCommand,
    members?: readonly TeamMember[],
    anchor?: TeamReportAnchor,
  ): TeamReceipt;
}

function requestConflict(): never {
  throw new AppError(
    'TEAM_REQUEST_CONFLICT',
    'Request key already used with different arguments.',
    409,
  );
}

function actorKey(actor: TeamActor) {
  if (actor.kind === 'user') return 'user';
  if (
    actor.kind !== 'agent' ||
    typeof actor.threadId !== 'string' ||
    !actor.threadId.trim() ||
    actor.threadId.includes('\0')
  )
    invalid();
  return 'agent:' + actor.threadId;
}

export class TeamsStore implements TeamRepository {
  private readonly logger: Logger;
  readonly pages: TeamPages;
  memberships(agent: string, teamId?: string) {
    return this.db.transaction((tx) => memberships(tx, agent, teamId));
  }
  setup(threadId: string) {
    return this.db.transaction((tx) => snapshot(tx, { kind: 'user' }, threadId, true));
  }
  managedPage(agent: string, q: ManagedQuery) {
    return this.db.transaction((tx) => managedPage(tx, agent, q));
  }
  protectsSession(threadId: string) {
    return !!this.db
      .select({ id: teamMembers.threadId })
      .from(teamMembers)
      .where(and(eq(teamMembers.threadId, threadId), eq(teamMembers.resident, true)))
      .get();
  }
  version() {
    return this.db.transaction((tx) => state(tx).version);
  }

  constructor(
    private readonly db: AppDatabase,
    logger: Logger = nullLogger,
    private readonly onReview?: (job: ReviewJob) => void,
  ) {
    this.pages = new TeamPages(db);
    this.logger = logger.child({ component: 'teams_store' });
  }

  status(threadId?: string): TeamsStatus {
    return this.db.transaction((tx) => status(tx, threadId));
  }

  reviews(teamId: string, history: boolean) {
    return this.db.transaction((tx) => {
      if (!state(tx).enabled) disabled();
      return reviewReport(tx, teamId, history);
    });
  }

  read(actor: TeamActor, leaderThreadId?: string): TeamsSnapshot {
    actorKey(actor);
    return this.db.transaction((tx) => snapshot(tx, actor, leaderThreadId));
  }

  reserveDispatch(actor: TeamActor, command: TeamDispatchCommand, members: readonly TeamMember[]) {
    return this.dispatch(actor, command, members, 'reserve')!;
  }

  readDispatch(actor: TeamActor, command: TeamDispatchCommand, members: readonly TeamMember[]) {
    return this.dispatch(actor, command, members, 'read');
  }

  finishDispatch(
    actor: TeamActor,
    command: TeamDispatchCommand,
    members: readonly TeamMember[],
    outcome: TeamDispatchOutcome,
  ) {
    return this.dispatch(actor, command, members, { outcome })!;
  }

  private dispatch(
    actor: TeamActor,
    command: TeamDispatchCommand,
    members: readonly TeamMember[],
    action: DispatchAction,
  ): TeamDispatchReceipt | undefined {
    const result = this.transact(actor, command, members, undefined, action);
    if (!result) return;
    const { type, teamId, taskId } = command;
    return { ...result, type, teamId, taskId, dispatch: result.dispatch! };
  }

  execute(
    actor: TeamActor,
    input: TeamCommand,
    members: readonly TeamMember[] = [],
    anchor?: TeamReportAnchor,
  ): TeamReceipt {
    return this.transact(actor, input, members, anchor)!;
  }

  private transact(
    actor: TeamActor,
    input: TeamCommand,
    members: readonly TeamMember[],
    anchor?: TeamReportAnchor,
    action?: DispatchAction,
  ): TeamReceipt | undefined {
    const parsed = teamCommandSchema.safeParse(input);
    if (!parsed.success) invalid();
    const command = parsed.data;
    const { requestKey, type } = command;
    if ((type === 'dispatchTask') !== (action !== undefined)) invalid();
    const operationId = requestDigest([actorKey(actor), requestKey]);
    const digest = requestDigest(command);
    const reviews: ReviewJob[] = [];
    const log = this.logger.child({
      operationId,
      kind: type,
      ...(actor.kind === 'agent' ? { threadId: actor.threadId } : {}),
    });
    try {
      const result = this.db.transaction(
        (tx) => {
          const current = state(tx);
          if (!current.enabled && type !== 'setEnabled') disabled();
          const prior = tx
            .select()
            .from(teamReceipts)
            .where(eq(teamReceipts.operationId, operationId))
            .get();
          const apply = (): (Mutation & { replayed: boolean }) | undefined => {
            if (command.type === 'dispatchTask') {
              const task = dispatchTarget(tx, actor, command, members, prior?.receipt.dispatch);
              if (prior && prior.digest !== digest) requestConflict();
              return dispatchTask(tx, command, task, action!, prior?.receipt.dispatch);
            }
            const run =
              command.type === 'handleInbox' || command.type === 'submitRequest'
                ? authorizeInbox(tx, actor, command, members, anchor, prior?.receipt)
                : authorize(tx, actor, command, members, current, anchor, prior?.receipt);
            if (prior) {
              if (prior.digest !== digest) requestConflict();
              return { receipt: prior.receipt, replayed: true, changed: false };
            }
            return { ...run(), replayed: false };
          };
          const mutation = apply();
          if (!mutation || mutation.replayed) return mutation;
          if (mutation.changed) {
            const existingQuestion = syncInbox(tx, actor, command, mutation);
            const review = reviewMutation(
              tx,
              actor,
              command,
              mutation.receipt,
              mutation.questionChanged === true,
              existingQuestion,
            );
            if (review) reviews.push(review);
            if (command.type === 'updateTask' && mutation.milestones)
              reviews.push(
                ...readyReviews(
                  tx,
                  actor,
                  command.teamId,
                  command.taskId,
                  mutation.receipt.version,
                  mutation.milestones,
                ),
              );
            const version = current.version + 1;
            const enabled = command.type === 'setEnabled' ? command.enabled : current.enabled;
            tx.insert(teamsState)
              .values({ id: 1, enabled, version })
              .onConflictDoUpdate({ target: teamsState.id, set: { enabled, version } })
              .run();
          }
          if (!prior)
            tx.insert(teamReceipts)
              .values({ operationId, digest, receipt: mutation.receipt })
              .run();
          return mutation;
        },
        { behavior: action === 'read' ? 'deferred' : 'immediate' },
      );
      if (!result) return;
      const { receipt, changed, replayed } = result;
      for (const review of reviews) {
        if (review.skipReason) {
          log.info('teams.review_skipped', {
            jobId: review.id,
            threadId: review.leaderThreadId,
            kind: review.kind,
            reason: review.skipReason,
          });
          continue;
        }
        log.info('teams.review_registered', {
          jobId: review.id,
          threadId: review.leaderThreadId,
          sourceThreadId: review.sourceThreadId,
          kind: review.kind,
        });
        // The write and receipt have already committed. A scheduling fault
        // cannot turn this into a failed command or justify replaying it.
        try {
          this.onReview?.(review);
        } catch (error) {
          log.error('teams.review_schedule_failed', { jobId: review.id, ...errorFields(error) });
        }
      }
      if (changed && receipt.dispatch) {
        const state = receipt.dispatch.status;
        log[state === 'unknown' || state === 'failed' ? 'warn' : 'info'](
          'teams.dispatch_committed',
          {
            operationId: receipt.dispatch.operationId,
            threadId: receipt.dispatch.assigneeThreadId,
            state,
            version: String(receipt.version),
            outcome: state === 'unknown' ? 'uncertain' : 'success',
          },
        );
      } else if (changed)
        log.info('teams.committed', {
          outcome: 'success',
          version: String(receipt.version),
          ...(command.type === 'handleInbox' ? { state: command.resolution.action } : {}),
          ...(command.type === 'setEnabled'
            ? { state: command.enabled ? 'enabled' : 'disabled' }
            : {}),
        });
      else if (action !== 'read') log.debug('teams.unchanged', { outcome: 'success', replayed });
      return { ...receipt, type, requestKey, replayed };
    } catch (error) {
      if (error instanceof AppError) {
        log.warn('teams.rejected', { outcome: 'rejected', ...errorFields(error) });
        throw error;
      }
      log.error('teams.failed', { outcome: 'failed', ...errorFields(error) });
      // SQL errors can contain bound values. Do not expose them to HTTP or MCP.
      throw new AppError('TEAM_STORAGE_FAILED', 'Teams write failed.', 500);
    }
  }
}
