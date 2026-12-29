import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { idSchema } from '../../shared/validation.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { hashedOperationKey, toolResult } from './tools.js';

const inputSchema = z.strictObject({
  target_thread_id: idSchema
    .refine((id) => id.trim() === id)
    .optional()
    .describe(
      'Omit for the calling session. Otherwise use an exact ID from list_sessions or create_session.',
    ),
  // Keep the original arguments intact for the live call check. The gateway validates and trims.
  name: z.string().describe('A nonblank single line of up to 100 characters after trimming.'),
  request_key: z
    .uuid()
    .optional()
    .describe('Reuse this key with identical arguments to check the saved receipt.'),
});

export function registerRenameSession(server: McpServer, service: GatewayService, logger: Logger) {
  server.registerTool(
    'rename_session',
    {
      description:
        'Rename the current or specified unarchived Covro-managed session without sending a message or starting a turn. Only an acknowledged receipt confirms the new name. Reuse the same request_key to check an unknown result.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (input, { _meta, signal }) => {
      let target = input.target_thread_id;
      let requestKey = input.request_key;
      let operationId: string | undefined;
      try {
        const caller = await requireManagedSession(service, _meta, 'rename_session', input, signal);
        target ??= caller.threadId;
        requestKey ??= hashedOperationKey(
          'covro.session.rename.native',
          caller.threadId,
          caller.callId,
        );
        const id = hashedOperationKey('covro.session.rename', caller.threadId, requestKey);
        operationId = id;
        const threadId = target;
        const receipt = await withLogContext(
          { sourceThreadId: caller.threadId, turnId: caller.turnId },
          () => service.renameThread(threadId, { clientOperationId: id, name: input.name }, caller),
        );
        return toolResult(
          {
            target_thread_id: threadId,
            request_key: requestKey,
            operation_id: id,
            status: receipt.status,
            ...(receipt.status === 'acknowledged'
              ? { name: (receipt.result as { name: string }).name }
              : {}),
            ...(receipt.error ? { error: receipt.error } : {}),
          },
          receipt.status === 'failed' || receipt.status === 'unknown',
        );
      } catch (error) {
        if (
          !signal.aborted &&
          (!(error instanceof AppError) || error.code === 'MCP_SESSION_REQUIRED')
        )
          logger.warn('mcp.session_rename_failed', { operationId, ...errorFields(error) });
        return toolResult(
          {
            target_thread_id: target,
            request_key: requestKey,
            operation_id: operationId,
            status: 'failed',
            error:
              error instanceof AppError
                ? error.toJSON()
                : { code: 'INTERNAL_ERROR', message: 'Unable to rename session' },
          },
          true,
        );
      }
    },
  );
}
