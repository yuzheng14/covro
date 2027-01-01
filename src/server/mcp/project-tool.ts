import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { createProjectSchema } from '../../shared/validation.js';
import { resolveProjectPath } from '../project-paths.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { hashedOperationKey, toolResult } from './tools.js';

// Preserve the original arguments for comparison with the live Codex item.
const inputSchema = z.strictObject({
  path: z.string().max(4096).describe('Path to an existing directory on the Covro host.'),
  name: z.string().max(4096).optional().describe('Name for a newly registered directory only.'),
  request_key: z
    .uuid()
    .optional()
    .describe('Reuse this key with identical arguments to check the receipt.'),
});

export function registerProjectTool(
  server: McpServer,
  service: GatewayService,
  logger: Logger,
  workDir?: () => string | undefined,
) {
  server.registerTool(
    'create_project',
    {
      description:
        'When requested by the user, register an existing directory as a Covro project. Relative paths use the configured workDir. No directory, clone, session or turn is created. Reuse request_key with identical arguments to recover a receipt. An already registered directory keeps its ID and name. Pass the returned project_id to create_session only in a separate, authorized call.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (input, { _meta, signal }) => {
      let operationId: string | undefined;
      let requestKey: string | undefined;
      try {
        const caller = await requireManagedSession(service, _meta, 'create_project', input, signal);
        signal.throwIfAborted();
        const { threadId, turnId } = caller;
        requestKey =
          input.request_key ??
          hashedOperationKey('covro.project.create.native', threadId, caller.callId);
        const id = hashedOperationKey('covro.project.create', threadId, requestKey);
        operationId = id;
        const parsed = createProjectSchema.safeParse({ path: input.path, name: input.name });
        if (!parsed.success)
          throw new AppError(
            'VALIDATION_ERROR',
            'Supply an existing directory and an optional project name of up to 100 characters.',
            400,
          );
        const receipt = withLogContext({ sourceThreadId: threadId, turnId }, () =>
          service.createManagedProject(id, { path: input.path, name: input.name }, caller, () =>
            resolveProjectPath(parsed.data.path, workDir?.()),
          ),
        );
        const project = receipt.result as { projectId: string; name: string; path: string };
        return toolResult({
          status: receipt.status,
          request_key: requestKey,
          operation_id: operationId,
          project_id: project.projectId,
          name: project.name,
          path: project.path,
        });
      } catch (error) {
        if (!signal.aborted)
          logger.warn('mcp.project_create_rejected', { operationId, ...errorFields(error) });
        return toolResult(
          {
            status: 'failed',
            ...(requestKey ? { request_key: requestKey, operation_id: operationId } : {}),
            error:
              error instanceof AppError
                ? error.toJSON()
                : {
                    code: 'INTERNAL_ERROR',
                    message: 'Unable to confirm the project registration.',
                  },
          },
          true,
        );
      }
    },
  );
}
