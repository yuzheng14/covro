import { z } from 'zod';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import type { ManagedRestartController } from '../restart-continuation.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { hashedOperationKey, toolResult } from './tools.js';

export const scheduleRestartInput = z
  .object({
    request_key: z
      .string()
      .uuid()
      .optional()
      .describe('Reuse this key to read the original restart receipt.'),
  })
  .strict();

export async function scheduleManagedRestart(
  service: GatewayService,
  restart: ManagedRestartController,
  logger: Logger,
  input: z.infer<typeof scheduleRestartInput>,
  meta: unknown,
  signal: AbortSignal,
) {
  let requestKey: string | undefined;
  let restartId: string | undefined;
  try {
    const caller = await requireManagedSession(service, meta, 'schedule_restart', input, signal);
    requestKey =
      input.request_key ??
      hashedOperationKey('covro.restart.native', caller.threadId, caller.callId);
    restartId = hashedOperationKey('covro.restart', caller.threadId, requestKey);
    const operationId = hashedOperationKey('covro.restart.resume', caller.threadId, restartId);
    const { run, source, continuation } = await restart.scheduleManaged(
      restartId,
      caller.threadId,
      () => service.captureRestartContinuation(operationId, caller),
    );
    return toolResult({
      request_key: requestKey,
      restart_id: run.id,
      status: run.phase === 'waiting' ? 'scheduled' : run.phase,
      thread_id: source.threadId,
      source_turn_id: source.turnId,
      ...(run.failure ? { failure: run.failure } : {}),
      ...(continuation
        ? {
            continuation: {
              operation_id: operationId,
              status: continuation.status,
              ...(continuation.turnId ? { turn_id: continuation.turnId } : {}),
              ...(continuation.error ? { error: continuation.error } : {}),
            },
          }
        : {}),
    });
  } catch (error) {
    if (!signal.aborted)
      logger.warn('mcp.schedule_restart_failed', { operationId: restartId, ...errorFields(error) });
    return toolResult(
      {
        ...(requestKey ? { request_key: requestKey } : {}),
        status: 'failed',
        error:
          error instanceof AppError
            ? error.toJSON()
            : { code: 'INTERNAL_ERROR', message: 'Unable to confirm the restart reservation' },
      },
      true,
    );
  }
}
