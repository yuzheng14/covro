import { instructionAuthority, hintTool } from '../../codex/instruction-hooks.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import { saveInstructionsSchema } from '../../shared/instructions.js';
import { teamSourceSchema } from '../../shared/teams.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { toolResult } from './tools.js';

const edit = z.strictObject({
  content: saveInstructionsSchema.shape.content.describe(
    'Full replacement. An empty string clears this layer.',
  ),
  enabled: z.boolean(),
  expected_version: saveInstructionsSchema.shape.expectedVersion.describe(
    'Current layer version from get_effective_instructions. Use 0 for the first edit.',
  ),
});
const teamEdit = edit.extend({
  team_id: teamSourceSchema.shape.threadId,
  request_key: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]{1,128}$/)
    .describe('Reuse with identical arguments to check this team edit.'),
});
type Invocation =
  | { name: 'get_effective_instructions'; input: Record<string, never> }
  | { name: 'set_instance_instructions' | 'set_session_instructions'; input: z.infer<typeof edit> }
  | { name: 'set_team_instructions'; input: z.infer<typeof teamEdit> };

export function registerInstructionTools(
  server: McpServer,
  service: GatewayService,
  logger: Logger,
) {
  async function invoke(call: Invocation, extra: { _meta?: unknown; signal: AbortSignal }) {
    let threadId: string | undefined;
    try {
      const caller = await requireManagedSession(
        service,
        extra._meta,
        call.name,
        call.input,
        extra.signal,
      );
      threadId = caller.threadId;
      return withLogContext({ threadId, turnId: caller.turnId }, () => {
        caller.assertCurrent(caller.threadId);
        if (extra.signal.aborted)
          throw new AppError('MCP_SESSION_REQUIRED', 'Call cancelled.', 403);
        const store = service.instructions;
        if (call.name === 'get_effective_instructions') {
          const { layers, revision } = store.effective(caller.threadId);
          const result = toolResult({
            thread_id: caller.threadId,
            revision,
            rule: instructionAuthority,
            layers: layers.map(({ teamId, teamName, isDefault, updatedAt, ...layer }) => ({
              ...layer,
              updated_at: updatedAt,
              ...(teamId !== undefined && { team_id: teamId, team_name: teamName }),
              ...(isDefault !== undefined && { is_default: isDefault }),
            })),
          });
          store.hooks.expectRead(
            caller.threadId,
            caller.turnId,
            caller.callId,
            revision,
            result.content[0]!.text,
          );
          return result;
        }
        const input = {
          content: call.input.content,
          enabled: call.input.enabled,
          expectedVersion: call.input.expected_version,
        };
        if (call.name === 'set_instance_instructions')
          return toolResult({
            status: 'confirmation_required',
            saved: false,
            ...store.proposeInstance(caller.threadId, input),
            action:
              'Show the difference to the user. Only the user can save it in Settings → AI configuration for this instance.',
          });
        const team =
          call.name === 'set_team_instructions'
            ? { teamId: call.input.team_id, requestKey: call.input.request_key }
            : undefined;
        const receipt = store.saveManaged(caller.threadId, input, team);
        return toolResult({
          status: 'saved',
          ...receipt,
          ...(team
            ? { team_id: team.teamId, request_key: team.requestKey }
            : { thread_id: caller.threadId }),
        });
      });
    } catch (error) {
      logger.warn('instructions.tool_failed', { kind: call.name, threadId, ...errorFields(error) });
      return toolResult(
        {
          error: {
            code: error instanceof AppError ? error.code : 'INSTRUCTIONS_UNAVAILABLE',
            message:
              'Read the current instructions in this managed session and check authorization and version before retrying. Do not rely on historical roles.',
          },
        },
        true,
      );
    }
  }
  server.registerTool(
    hintTool,
    {
      description:
        'Internal lifecycle hook. For model reads use get_effective_instructions instead.',
      inputSchema: z.strictObject({
        event: z.enum(['SessionStart', 'UserPromptSubmit']),
        session_id: teamSourceSchema.shape.threadId,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    ({ event, session_id }) => toolResult(service.instructions.hooks.hint(session_id, event)),
  );
  server.registerTool(
    'get_effective_instructions',
    {
      description:
        'Read the current instance, team rules, assigned roles and personal instructions for the calling session before work, after resume, fork or compaction, and whenever versions change. Stop if you cannot confirm current duties.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) => invoke({ name: 'get_effective_instructions', input }, extra),
  );
  server.registerTool(
    'set_instance_instructions',
    {
      description:
        'Propose a change for this Covro instance only. Show the before and after values for user confirmation in Settings. This tool cannot save or approve a proposal.',
      inputSchema: edit,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) => invoke({ name: 'set_instance_instructions', input }, extra),
  );
  server.registerTool(
    'set_session_instructions',
    {
      description:
        'Only on explicit user request, replace the calling session’s personal instructions. Does not modify roles or authorize actions.',
      inputSchema: edit,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    (input, extra) => invoke({ name: 'set_session_instructions', input }, extra),
  );
  server.registerTool(
    'set_team_instructions',
    {
      description:
        'Current team leader only. Update collaboration rules within authorized scope. Use empty content and enabled=true to restore direct coordination by responsibility. Escalate unresolved disagreements to the leader. Never substitute for user approval.',
      inputSchema: teamEdit,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    (input, extra) => invoke({ name: 'set_team_instructions', input }, extra),
  );
}
