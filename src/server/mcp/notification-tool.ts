import type { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import type { GatewayService } from '../service.js';
import { notificationIdentity, notifyUserInput } from '../agent-notifications.js';
import { requireManagedSession } from './session-context.js';
import { toolResult } from './tools.js';

export { notifyUserInput };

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
    const identity = notificationIdentity(caller.threadId, caller.callId, input.request_key);
    requestKey = identity.requestKey;
    const { id } = identity;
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
