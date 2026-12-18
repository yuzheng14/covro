import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { AppError } from '../../shared/errors.js';
import {
  teamCommandSchema,
  teamSourceSchema,
  teamTaskStatusSchema,
  teamWaitingSchema,
  type TeamCommand,
  type TeamReceipt,
  type TeamsSnapshot,
} from '../../shared/teams.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { toolResult } from './tools.js';

// Keep native arguments intact for the stdio match. Parse the domain command only afterwards.
const invalid = { error: 'Invalid Teams arguments' };
const id = teamSourceSchema.shape.threadId;
const version = z.int().positive();
const title = z.string().min(1).max(300);
const nextStep = z.string().max(2000);
const mutation = {
  team_id: id,
  request_key: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]{1,128}$/)
    .describe(
      'Choose a unique key before writing. Repeat it with identical input to recover the receipt.',
    ),
};

const listInput = z.strictObject(
  {
    team_id: id.optional(),
    task_id: id.optional(),
    result_id: id.optional().describe('Include the latest conclusion for this result only.'),
  },
  invalid,
);
const createInput = z.strictObject(
  {
    ...mutation,
    title,
    assignee_thread_id: id.nullable().describe('An available team member or null for unassigned.'),
    next_step: nextStep.optional(),
  },
  invalid,
);
const updateInput = z.strictObject(
  {
    ...mutation,
    task_id: id,
    expected_version: version.describe('Current task version from list_team_tasks.'),
    title: title.optional(),
    assignee_thread_id: id.nullable().optional(),
    status: teamTaskStatusSchema.optional(),
    next_step: nextStep.optional(),
    waiting: z
      .strictObject(
        {
          kind: teamWaitingSchema.shape.kind,
          target: teamWaitingSchema.shape.target.describe(
            'Required when waiting for someone other than the user.',
          ),
          reason: teamWaitingSchema.shape.reason,
        },
        invalid,
      )
      .nullable()
      .optional(),
  },
  invalid,
);
const publishInput = z.strictObject(
  {
    ...mutation,
    task_id: id,
    expected_task_version: version,
    result_id: id.optional(),
    expected_version: version
      .optional()
      .describe('Current result version, required only with result_id.'),
    title,
    summary: z.string().min(1).max(32000),
    url: z.string().max(2048).optional(),
    file_path: z.string().max(4096).optional(),
  },
  invalid,
);

type TeamCall =
  | { tool: 'list_team_tasks'; input: z.infer<typeof listInput> }
  | { tool: 'create_team_task'; input: z.infer<typeof createInput> }
  | { tool: 'update_team_task'; input: z.infer<typeof updateInput> }
  | { tool: 'publish_team_result'; input: z.infer<typeof publishInput> };

type TeamMutation = Extract<TeamCommand, { type: 'createTask' | 'updateTask' | 'publishResult' }>;
function command(call: Exclude<TeamCall, { tool: 'list_team_tasks' }>): TeamMutation {
  const identity = { teamId: call.input.team_id, requestKey: call.input.request_key };
  switch (call.tool) {
    case 'create_team_task':
      return {
        ...identity,
        type: 'createTask',
        title: call.input.title,
        assigneeThreadId: call.input.assignee_thread_id,
        nextStep: call.input.next_step,
      };
    case 'update_team_task': {
      const { task_id, expected_version, title, assignee_thread_id, status, next_step, waiting } =
        call.input;
      return {
        ...identity,
        type: 'updateTask',
        taskId: task_id,
        expectedVersion: expected_version,
        title,
        assigneeThreadId: assignee_thread_id,
        status,
        nextStep: next_step,
        waiting,
      };
    }
    case 'publish_team_result': {
      const {
        task_id,
        expected_task_version,
        result_id,
        expected_version,
        title,
        summary,
        url,
        file_path,
      } = call.input;
      return {
        ...identity,
        type: 'publishResult',
        taskId: task_id,
        expectedTaskVersion: expected_task_version,
        resultId: result_id,
        expectedVersion: expected_version,
        title,
        summary,
        url,
        filePath: file_path,
      };
    }
  }
}

function receipt(value: TeamReceipt) {
  return toolResult({
    request_key: value.requestKey,
    team_id: value.teamId,
    task_id: value.taskId,
    result_id: value.resultId,
    version: value.version,
    replayed: value.replayed,
  });
}

// TeamService scopes the snapshot to the actor. Keep Web read state, history and
// instance counters out of the model context, even on a detail request.
function list(snapshot: TeamsSnapshot, input: z.infer<typeof listInput>, threadId: string) {
  if (!snapshot.enabled) throw new AppError('TEAMS_DISABLED', 'Teams is disabled', 403);
  const teams = snapshot.teams
    .filter((team) => !input.team_id || team.id === input.team_id)
    .map((team) => {
      const leader = team.leaderThreadId === threadId;
      const results = team.results.filter(
        (result) =>
          (!input.result_id || result.id === input.result_id) &&
          (!input.task_id || result.taskId === input.task_id),
      );
      const tasks = team.tasks.filter(
        (task) =>
          (!input.task_id || task.id === input.task_id) &&
          (!input.result_id || results.some((result) => result.taskId === task.id)),
      );
      return {
        team_id: team.id,
        name: team.name,
        role: leader ? 'leader' : 'member',
        ...(leader && !input.result_id
          ? {
              members: team.members.map((member) => ({
                thread_id: member.threadId,
                project_id: member.projectId,
                title: member.title,
                available: member.available,
              })),
            }
          : {}),
        tasks: tasks.map((task) => ({
          task_id: task.id,
          version: task.version,
          title: task.title,
          status: task.status,
          assignee_thread_id: task.assigneeThreadId,
          next_step: task.nextStep,
          waiting: task.waiting && {
            kind: task.waiting.kind,
            target: task.waiting.target,
            reason: task.waiting.reason,
          },
        })),
        results: results.map((result) => ({
          result_id: result.id,
          task_id: result.taskId,
          version: result.version,
          title: result.title,
          ...(input.result_id
            ? {
                summary: result.summary,
                url: result.url,
                file_path: result.filePath,
                file_unavailable: result.fileUnavailable,
              }
            : {}),
        })),
      };
    })
    .filter((team) => (!input.task_id && !input.result_id) || team.tasks.length > 0);
  return toolResult({ teams });
}

export function registerTeamTools(server: McpServer, service: GatewayService, logger: Logger) {
  async function invoke(call: TeamCall, meta: unknown, signal: AbortSignal) {
    const started = performance.now();
    let log = logger.child({ kind: call.tool });
    try {
      const caller = await requireManagedSession(service, meta, call.tool, call.input, signal);
      const { threadId, turnId } = caller;
      log = log.child({ threadId, turnId });
      const actor = { ...caller, kind: 'agent' as const };
      return await withLogContext({ threadId, turnId }, async () => {
        signal.throwIfAborted();
        caller.assertCurrent(threadId);
        if (call.tool === 'list_team_tasks') {
          const snapshot = await service.teams.read(actor);
          signal.throwIfAborted();
          caller.assertCurrent(threadId);
          return list(snapshot, call.input, threadId);
        }
        const parsed = teamCommandSchema.safeParse(command(call));
        if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid Teams arguments');
        const saved = await service.teams.execute(actor, parsed.data);
        signal.throwIfAborted();
        caller.assertCurrent(threadId);
        log.debug('mcp.team_completed', {
          outcome: 'acknowledged',
          replayed: saved.replayed,
          durationMs: Math.round(performance.now() - started),
        });
        return receipt(saved);
      });
    } catch (error) {
      log.warn('mcp.team_rejected', {
        outcome: signal.aborted
          ? 'aborted'
          : error instanceof AppError
            ? 'rejected'
            : 'unconfirmed',
        durationMs: Math.round(performance.now() - started),
        ...errorFields(error),
      });
      // Never forward gateway exception text, paths, arguments or previous receipts.
      const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
      return toolResult(
        {
          error: {
            code,
            message:
              code === 'TEAMS_DISABLED'
                ? 'Teams is disabled. Only the user can enable it in Settings.'
                : 'Unable to confirm this Teams request. Check access and current versions. For a lost receipt, repeat the original input and key.',
          },
        },
        true,
      );
    }
  }

  // Loaded Codex sessions can cache the catalog. Gate every call, including replays, in TeamService.
  const access =
    'Requires experimental Teams enabled and current membership in this managed session. ';
  // Match create_session. Codex 0.178.0 can skip write approval with openWorldHint: false.
  const write = { readOnlyHint: false, destructiveHint: false };
  server.registerTool(
    'list_team_tasks',
    {
      description:
        access +
        'List your assignments, waits and result titles. Leaders also see team members and all tasks. Pass result_id for the latest conclusion. This never marks a result read.',
      inputSchema: listInput,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    (input, extra) => invoke({ tool: 'list_team_tasks', input }, extra._meta, extra.signal),
  );
  server.registerTool(
    'create_team_task',
    {
      description:
        access +
        'Leaders only. Register explicitly requested work and optionally assign a member. This starts no work. Use send_session_message separately for an explicit handoff.',
      inputSchema: createInput,
      annotations: write,
    },
    (input, extra) => invoke({ tool: 'create_team_task', input }, extra._meta, extra.signal),
  );
  server.registerTool(
    'update_team_task',
    {
      description:
        access +
        'Take your assigned task with in_progress. Change only meaningful progress. Use blocked with waiting, then another status with waiting null to resolve it. Only leaders can rename or reassign. Progress sends no messages.',
      inputSchema: updateInput,
      annotations: write,
    },
    (input, extra) => invoke({ tool: 'update_team_task', input }, extra._meta, extra.signal),
  );
  server.registerTool(
    'publish_team_result',
    {
      description:
        access +
        'Publish a usable conclusion on your assigned task without completing it. Include both result_id and expected_version to replace the full result and links. Omit both for a new result.',
      inputSchema: publishInput,
      annotations: write,
    },
    (input, extra) => invoke({ tool: 'publish_team_result', input }, extra._meta, extra.signal),
  );
}
