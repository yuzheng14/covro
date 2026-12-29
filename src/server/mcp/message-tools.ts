import { z } from 'zod';
import { errorFields } from '../../logging/fields.js';
import { withLogContext } from '../../logging/context.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { SESSION_MESSAGE_MAX_LENGTH } from '../../shared/session-message.js';
import { idSchema } from '../../shared/validation.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { hashedOperationKey, toolResult } from './tools.js';

export const sendSessionMessageInput = z
  .object({
    target_thread_id: idSchema.describe(
      'The target Covro session ID. For a reply, use the source_thread_id of the received Agent message.',
    ),
    message: z
      .string()
      .max(SESSION_MESSAGE_MAX_LENGTH)
      .refine((value) => Boolean(value.trim()), 'Message is required'),
    team: z
      .strictObject({ team_id: idSchema, task_id: idSchema, reply_to: z.uuid().optional() })
      .optional()
      .describe(
        'For a task question include team_id and task_id. To reply repeat that scope with reply_to set to the question operation_id. Delivery alone is not an answer.',
      ),
    request_key: z
      .string()
      .uuid()
      .optional()
      .describe('Reuse this key and identical arguments to inspect the same send.'),
  })
  .strict();

export async function sendSessionMessage(
  service: GatewayService,
  logger: Logger,
  input: z.infer<typeof sendSessionMessageInput>,
  meta: unknown,
  signal: AbortSignal,
) {
  let requestKey: string | undefined;
  let operationId: string | undefined;
  try {
    const caller = await requireManagedSession(
      service,
      meta,
      'send_session_message',
      input,
      signal,
    );
    requestKey =
      input.request_key ??
      hashedOperationKey('covro.session.message.native', caller.threadId, caller.callId);
    const id = hashedOperationKey('covro.session.message', caller.threadId, requestKey);
    operationId = id;
    const receipt = await withLogContext({ threadId: caller.threadId, turnId: caller.turnId }, () =>
      service.sendSessionMessage(
        input.target_thread_id,
        {
          clientOperationId: id,
          message: input.message,
          ...(input.team && {
            contact: {
              teamId: input.team.team_id,
              taskId: input.team.task_id,
              replyTo: input.team.reply_to,
            },
          }),
        },
        caller,
      ),
    );
    return toolResult(
      {
        request_key: requestKey,
        operation_id: operationId,
        status: receipt.status,
        ...('answered' in receipt && { answered: receipt.answered }),
        target_thread_id: receipt.targetThreadId,
        ...('turnId' in receipt && receipt.turnId ? { turn_id: receipt.turnId } : {}),
        ...('error' in receipt && receipt.error ? { error: receipt.error } : {}),
      },
      receipt.status === 'failed' || receipt.status === 'unknown',
    );
  } catch (error) {
    if (!signal.aborted && !(error instanceof AppError))
      logger.warn('mcp.session_message_failed', errorFields(error));
    return toolResult(
      {
        ...(requestKey ? { request_key: requestKey } : {}),
        ...(operationId ? { operation_id: operationId } : {}),
        status: 'failed',
        error:
          error instanceof AppError
            ? error.toJSON()
            : { code: 'INTERNAL_ERROR', message: 'Unable to send the session message' },
      },
      true,
    );
  }
}
