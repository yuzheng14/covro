import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { cursorSchema, idSchema } from '../../shared/validation.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { toolResult } from './tools.js';

export const listSessionsInput = z
  .object({
    project_id: idSchema
      .nullable()
      .optional()
      .describe(
        'Use a project ID from list_projects. Omit for your current scope or use null for unassigned sessions.',
      ),
    query: z
      .string()
      .max(256)
      .refine((value) => Boolean(value.trim()), 'Title search must not be blank')
      .optional()
      .describe('Substring of the session title.'),
    cursor: cursorSchema
      .optional()
      .describe('Pass next_cursor from the previous page with the same filters.'),
    archived: z
      .boolean()
      .optional()
      .describe('Set true to list archived sessions only. Defaults to unarchived sessions.'),
  })
  .strict();

export async function listSessions(
  service: GatewayService,
  logger: Logger,
  input: z.infer<typeof listSessionsInput>,
  meta: unknown,
  signal: AbortSignal,
) {
  try {
    const caller = await requireManagedSession(service, meta, 'list_sessions', input, signal);
    const { projectId, sessions, nextCursor } = await withLogContext(
      { threadId: caller.threadId, turnId: caller.turnId },
      () =>
        service.listManagedSessions(
          {
            projectId: input.project_id,
            query: input.query,
            cursor: input.cursor,
            archived: input.archived,
          },
          caller,
        ),
    );
    return toolResult({
      project_id: projectId,
      sessions: sessions.map((session) => ({
        thread_id: session.id,
        title: session.title,
        status: session.status,
        archived: Boolean(session.archived),
        ...(session.updatedAt === undefined ? {} : { updated_at: session.updatedAt }),
      })),
      next_cursor: nextCursor,
    });
  } catch (error) {
    if (!signal.aborted && (!(error instanceof AppError) || error.code === 'MCP_SESSION_REQUIRED'))
      logger.warn('mcp.session_list_failed', errorFields(error));
    return toolResult(
      {
        error:
          error instanceof AppError
            ? error.toJSON()
            : { code: 'INTERNAL_ERROR', message: 'Unable to list sessions' },
      },
      true,
    );
  }
}
