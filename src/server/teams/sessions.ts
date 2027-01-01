import { isAbsolute, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CodexClient } from '../../codex/types.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import type { TeamMember } from '../../shared/teams.js';
import type { RunStatus, TurnView } from '../../shared/types.js';
import type { OperationStore } from '../db/operations.js';
import { validateReferencePath, type ReferenceScope } from '../file-references.js';
import type { WorkspaceRegistry } from '../workspaces.js';

interface SessionOptions {
  codex: CodexClient;
  store: OperationStore;
  workspaces: WorkspaceRegistry;
  archiveVersion(threadId: string, projectId: string | null): number;
  referenceScope(cwd: string, threadId: string): ReferenceScope;
  logger: Logger;
}

export interface TeamSession {
  status: RunStatus;
  empty?: boolean;
  member: TeamMember;
  current(): boolean;
  file(path: string): Promise<() => boolean>;
  findDelivery(operationId: string, turnId?: string): Promise<string | undefined>;
}

/** A request-local proof. Never normalize, resume, or adopt history on behalf of Teams. */
export class TeamSessions {
  constructor(private readonly options: SessionOptions) {}

  async resolve(threadId: string): Promise<TeamSession | undefined> {
    const { codex, store, workspaces, archiveVersion, referenceScope, logger } = this.options;
    const epoch = codex.epoch;
    const link = store.getThreadLink(threadId);
    if (!link || !codex.ready) return;
    const { cwd, projectId } = link;
    try {
      const revision = archiveVersion(threadId, projectId);
      const thread = await codex.readThreadMetadata(threadId);
      if (thread.id !== threadId || thread.archived || thread.source !== link.source) return;
      const current = () => {
        try {
          const latest = store.getThreadLink(threadId);
          return (
            codex.ready &&
            epoch === codex.epoch &&
            latest?.cwd === cwd &&
            latest.projectId === projectId &&
            latest.source === link.source &&
            archiveVersion(threadId, projectId) === revision &&
            workspaces.assertOwnership(projectId, thread.cwd, threadId).cwd === cwd
          );
        } catch {
          return false;
        }
      };
      if (!current()) return;
      // Reuse evidence within one snapshot only. Full history is needed for
      // lost starts with no known turn, or for adapters without per-turn reads.
      const reads = new Map<string | undefined, Promise<Pick<TurnView, 'id' | 'items'>[]>>();
      const history = async (turnId?: string) => {
        if (turnId && codex.readThreadTurnItems)
          return [{ id: turnId, items: await codex.readThreadTurnItems(threadId, turnId) }];
        const result = await codex.readThread(threadId);
        if (
          result.id !== threadId ||
          result.archived ||
          result.source !== link.source ||
          workspaces.assertOwnership(projectId, result.cwd, threadId).cwd !== cwd
        )
          return [];
        return result.turns.filter((turn) => turn.threadId === threadId);
      };
      return {
        status: thread.status,
        empty:
          !thread.hasMessages &&
          !thread.turns.length &&
          !thread.goal &&
          !['running', 'waitingApproval', 'waitingInput'].includes(thread.status) &&
          !thread.actions.some((a) => a.status === 'pending' || a.status === 'responding') &&
          !store.activeForThread(threadId),
        member: { threadId, projectId, title: thread.title, available: true },
        current,
        async findDelivery(operationId, turnId) {
          if (!current()) return;
          const key = codex.readThreadTurnItems ? turnId : undefined;
          if (!reads.has(key)) reads.set(key, history(key));
          try {
            const turns = await reads.get(key)!;
            const matches = turns.filter(
              (turn) =>
                (!turnId || turn.id === turnId) &&
                turn.items.some(
                  (item) => item.type === 'userMessage' && item.clientId === operationId,
                ),
            );
            if (current() && matches.length === 1) return matches[0]!.id;
          } catch (error) {
            logger.debug('teams.history_unavailable', { operationId, ...errorFields(error) });
          }
        },
        // Use the source's composer scope, even when browser previews allow wider access.
        async file(path) {
          const scope = referenceScope(cwd, threadId);
          try {
            const local = isAbsolute(path) ? relative(cwd, path).split(sep).join('/') : path;
            await validateReferencePath(local, scope);
            return () => isDeepStrictEqual(referenceScope(cwd, threadId), scope);
          } catch {
            return () => false;
          }
        },
      };
    } catch (error) {
      logger.debug('teams.session_unavailable', errorFields(error));
    }
  }
}
