import { isAbsolute, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CodexClient } from '../../codex/types.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import type { TeamMember } from '../../shared/teams.js';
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
  member: TeamMember;
  current(): boolean;
  file(path: string): Promise<() => boolean>;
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
      return {
        member: { threadId, projectId, title: thread.title, available: true },
        current,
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
