import { eq } from 'drizzle-orm';
import { errorFields } from '../../logging/fields.js';
import { nullLogger, type Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { teamCommandSchema } from '../../shared/teams.js';
import type { AppDatabase } from '../db/index.js';
import { requestDigest } from '../db/operations.js';
import { teamReceipts, teamsState } from '../db/schema.js';
import { authorize, invalid, type TeamReportAnchor } from './store-commands.js';
import { disabled, snapshot, state, status } from './store-read.js';
import type {
  TeamActor,
  TeamCommand,
  TeamMember,
  TeamReceipt,
  TeamsSnapshot,
  TeamsStatus,
} from '../../shared/teams.js';

/** Synchronous boundary. Gateway resolves real threads and filters links before returning data. */
export interface TeamRepository {
  status(): TeamsStatus;
  /** Stored identities only. Fill titles and availability from the live directory. */
  read(actor: TeamActor): TeamsSnapshot;
  /** Supply verified identities for the actor, roster, assignments and explicit sources. */
  execute(
    actor: TeamActor,
    command: TeamCommand,
    members?: readonly TeamMember[],
    anchor?: TeamReportAnchor,
  ): TeamReceipt;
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

  constructor(
    private readonly db: AppDatabase,
    logger: Logger = nullLogger,
  ) {
    this.logger = logger.child({ component: 'teams_store' });
  }

  status(): TeamsStatus {
    return this.db.transaction(status);
  }

  read(actor: TeamActor): TeamsSnapshot {
    actorKey(actor);
    return this.db.transaction((tx) => snapshot(tx, actor));
  }

  execute(
    actor: TeamActor,
    input: TeamCommand,
    members: readonly TeamMember[] = [],
    anchor?: TeamReportAnchor,
  ): TeamReceipt {
    const parsed = teamCommandSchema.safeParse(input);
    if (!parsed.success) invalid();
    const command = parsed.data;
    const { requestKey, type } = command;
    const operationId = requestDigest([actorKey(actor), requestKey]);
    const digest = requestDigest(command);
    const log = this.logger.child({
      operationId,
      kind: type,
      ...(actor.kind === 'agent' ? { threadId: actor.threadId } : {}),
    });
    try {
      const { receipt, replayed, changed } = this.db.transaction(
        (tx) => {
          const current = state(tx);
          if (!current.enabled && type !== 'setEnabled') disabled();
          const apply = authorize(tx, actor, command, members, current, anchor);
          const prior = tx
            .select()
            .from(teamReceipts)
            .where(eq(teamReceipts.operationId, operationId))
            .get();
          if (prior) {
            if (prior.digest !== digest)
              throw new AppError(
                'TEAM_REQUEST_CONFLICT',
                'Request key already used with different arguments.',
                409,
              );
            return { receipt: prior.receipt, replayed: true, changed: false };
          }
          const mutation = apply();
          if (mutation.changed) {
            const version = current.version + 1;
            const enabled = command.type === 'setEnabled' ? command.enabled : current.enabled;
            tx.insert(teamsState)
              .values({ id: 1, enabled, version })
              .onConflictDoUpdate({ target: teamsState.id, set: { enabled, version } })
              .run();
          }
          tx.insert(teamReceipts).values({ operationId, digest, receipt: mutation.receipt }).run();
          return { ...mutation, replayed: false };
        },
        { behavior: 'immediate' },
      );
      if (changed)
        log.info('teams.committed', {
          outcome: 'success',
          version: String(receipt.version),
          ...(command.type === 'setEnabled'
            ? { state: command.enabled ? 'enabled' : 'disabled' }
            : {}),
        });
      else log.debug('teams.unchanged', { outcome: 'success', replayed });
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
