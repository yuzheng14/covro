import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { idSchema } from '../../shared/validation.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { hashedOperationKey, toolResult } from './tools.js';

export const sessionArchiveTools = {
  archive_session:
    'Archive another accessible Covro session. Skip resident members during cleanup. The target must be idle and have no active loops or resident protection in any team.',
  unarchive_session:
    'Unarchive another accessible Covro session. Use list_sessions with archived: true to find it. Call send_session_message separately to continue the conversation.',
};

export const sessionArchiveInput = z
  .object({
    target_thread_id: idSchema.describe('The ID of one session returned by list_sessions.'),
    request_key: z
      .string()
      .uuid()
      .optional()
      .describe('Reuse this key for retries of the same archive or unarchive operation.'),
  })
  .strict();

export async function changeSessionArchive(
  service: GatewayService,
  logger: Logger,
  tool: keyof typeof sessionArchiveTools,
  input: z.infer<typeof sessionArchiveInput>,
  meta: unknown,
  signal: AbortSignal,
) {
  const archived = tool === 'archive_session';
  const target = {
    action: archived ? 'archive' : 'unarchive',
    target_thread_id: input.target_thread_id,
  };
  let requestKey: string | undefined;
  let operationId: string | undefined;
  try {
    const caller = await requireManagedSession(service, meta, tool, input, signal);
    requestKey =
      input.request_key ??
      hashedOperationKey('covro.session.archive.native', caller.threadId, caller.callId);
    const id = hashedOperationKey('covro.session.archive', caller.threadId, requestKey);
    operationId = id;
    const receipt = await withLogContext(
      { sourceThreadId: caller.threadId, turnId: caller.turnId },
      () =>
        service.setThreadArchived(
          input.target_thread_id,
          { clientOperationId: id, archived },
          caller,
        ),
    );
    return toolResult(
      {
        ...target,
        request_key: requestKey,
        operation_id: operationId,
        status: receipt.status,
        ...(receipt.status === 'acknowledged' ? { archived } : {}),
        ...(receipt.error ? { error: receipt.error } : {}),
      },
      receipt.status === 'failed' || receipt.status === 'unknown',
    );
  } catch (error) {
    if (!signal.aborted && (!(error instanceof AppError) || error.code === 'MCP_SESSION_REQUIRED'))
      logger.warn('mcp.session_archive_failed', { kind: tool, operationId, ...errorFields(error) });
    return toolResult(
      {
        ...target,
        ...(requestKey ? { request_key: requestKey } : {}),
        ...(operationId ? { operation_id: operationId } : {}),
        status: 'failed',
        error:
          error instanceof AppError
            ? error.toJSON()
            : { code: 'INTERNAL_ERROR', message: 'Unable to change the session archive state' },
      },
      true,
    );
  }
}
