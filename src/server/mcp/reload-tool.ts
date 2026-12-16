import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { toolResult } from './tools.js';

// Avoid echoing arbitrary argument names in SDK validation failures.
export const reloadMcpInput = z.strictObject({}, { error: 'This tool takes no arguments' });

export async function reloadManagedMcp(
  service: GatewayService,
  logger: Logger,
  input: z.infer<typeof reloadMcpInput>,
  meta: unknown,
  signal: AbortSignal,
) {
  try {
    const caller = await requireManagedSession(service, meta, 'reload_mcp_config', input, signal);
    const { threadId, turnId } = caller;
    signal.throwIfAborted();
    caller.assertCurrent(threadId);
    const result = await withLogContext({ threadId, turnId }, () =>
      service.reloadMcpConfig({ threadId }),
    );
    caller.assertCurrent(threadId);
    return toolResult(result, ['failed', 'timeout', 'unsupported'].includes(result.status));
  } catch (error) {
    if (!signal.aborted) logger.warn('mcp.reload_rejected', errorFields(error));
    // Workspace errors may carry paths or other sensitive diagnostics.
    const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
    return toolResult(
      {
        status: 'failed',
        servers: [],
        error: { code, message: 'Unable to confirm the reload from this managed session.' },
      },
      true,
    );
  }
}
