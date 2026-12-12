import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { hashedOperationKey, toolResult } from './tools.js';

export const notifyUserInput = z
  .object({
    title: z
      .string()
      .max(120)
      .refine((value) => Boolean(value.trim()), 'Title is required'),
    message: z
      .string()
      .max(600)
      .refine((value) => Boolean(value.trim()), 'Message is required'),
    request_key: z
      .string()
      .uuid()
      .optional()
      .describe('Reuse this key and identical content to retry the same notification.'),
  })
  .strict();

export async function notifyUser(
  service: GatewayService,
  logger: Logger,
  input: z.infer<typeof notifyUserInput>,
  meta: unknown,
  signal: AbortSignal,
) {
  let requestKey: string | undefined;
  try {
    const caller = await requireManagedSession(service, meta, 'notify_user', input, signal);
    requestKey =
      input.request_key ??
      hashedOperationKey('covro.agent.notification.native', caller.threadId, caller.callId);
    const id = hashedOperationKey('covro.agent.notification', caller.threadId, requestKey);
    const source = withLogContext({ threadId: caller.threadId, turnId: caller.turnId }, () =>
      service.notifyUser(id, { title: input.title, message: input.message }, caller),
    );
    return toolResult({
      status: 'received',
      browser_display: 'unconfirmed',
      request_key: requestKey,
      notification_id: id,
      source_project_id: source.projectId,
      source_thread_id: source.threadId,
      source_turn_id: source.turnId,
    });
  } catch (error) {
    if (!signal.aborted)
      logger[error instanceof AppError ? 'debug' : 'warn'](
        'mcp.agent_notification_failed',
        errorFields(error),
      );
    return toolResult(
      {
        status: 'failed',
        ...(requestKey ? { request_key: requestKey } : {}),
        error:
          error instanceof AppError
            ? error.toJSON()
            : { code: 'INTERNAL_ERROR', message: 'Unable to accept the notification' },
      },
      true,
    );
  }
}
