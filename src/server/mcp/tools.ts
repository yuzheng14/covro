import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { Operation } from '../../shared/types.js';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope.js';
import { requireManagedSession } from './session-context.js';
import {
  deferredMemberSchema,
  idSchema,
  sessionModelSelectionSchema,
} from '../../shared/validation.js';
import type { GatewayService } from '../service.js';
import type { SessionCreationResult } from '../session-creation.js';

export const listProjectsInput = z.object({}).strict();
export const createSessionInput = z
  .object({
    project_id: idSchema
      .refine((id) => id !== UNASSIGNED_SCOPE && Boolean(id.trim()), 'Use a project ID or null')
      .nullable()
      .describe(
        'Required. Pass a verified ID from list_projects or explicit null for a new unassigned workspace. Omission is invalid.',
      ),
    prompt: z
      .string()
      .max(100_000)
      .refine((value) => Boolean(value.trim()), 'Prompt is required')
      .describe('Required initial user prompt. It is submitted immediately to the new session.'),
    notifications: z
      .boolean()
      .optional()
      .describe(
        'Defaults to true. Set false before the first turn to silence automatic completion, question and approval alerts. Explicit Agent notices and in-page requests remain available.',
      ),
    request_key: z
      .string()
      .uuid()
      .optional()
      .describe(
        'Reuse the same key for retries of one intended session. Returned on every response. Codex calls can omit this; their tool call ID supplies the key.',
      ),
  })
  .strict();

const fields = sessionModelSelectionSchema.shape;
export const managedCreateSessionInput = createSessionInput
  .extend({
    prompt: createSessionInput.shape.prompt
      .optional()
      .describe('Submit immediately for ordinary sessions. Omit for deferred team members.'),
    defer_start: z
      .boolean()
      .optional()
      .describe(
        'Prepare a team member silently. Supply team_id, role and responsibility together.',
      ),
    team_id: deferredMemberSchema.shape.teamId.optional(),
    role: deferredMemberSchema.shape.role.optional(),
    responsibility: deferredMemberSchema.shape.responsibility.optional(),
    resident: deferredMemberSchema.shape.resident.describe(
      'Only with defer_start. Protect this membership from routine archive.',
    ),
    model: fields.model.describe('Selectable model ID from list_models for the target.'),
    reasoning_effort: fields.reasoningEffort.describe('An effort supported by the selected model.'),
    service_tier: fields.serviceTier.describe(
      'Use fast only when supported. Null explicitly restores standard speed. Omit to retain defaults or inherit.',
    ),
    inherit_settings: fields.inheritSettings.describe(
      'Opt in to copying only model, effort and service tier from this active session. Explicit values take priority.',
    ),
  })
  .refine(
    (input) =>
      input.defer_start
        ? !!input.project_id &&
          !!input.team_id &&
          !!input.role &&
          !!input.responsibility &&
          input.prompt === undefined
        : !!input.prompt &&
          input.team_id === undefined &&
          input.resident === undefined &&
          input.role === undefined &&
          input.responsibility === undefined,
    'Supply a prompt or defer a fully specified team member.',
  );

export type ToolResult = {
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
};

export function toolResult(value: Record<string, unknown>, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
    ...(isError ? { isError: true } : {}),
  };
}

function operationKey(meta: Record<string, unknown> | undefined): string {
  if (
    typeof meta?.callId !== 'string' ||
    !meta.callId ||
    typeof meta.threadId !== 'string' ||
    !meta.threadId
  )
    throw new AppError(
      'REQUEST_KEY_REQUIRED',
      'Supply request_key when the client does not provide Codex threadId and callId metadata',
    );
  return hashedOperationKey('covro.session.create', meta.threadId, meta.callId);
}

export function hashedOperationKey(scope: string, threadId: string, key: string): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([scope, threadId, key]))
    .digest('hex');
  // UUIDv8: a stable application-defined ID, independent of the app-server epoch.
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function receipt(operation: Operation, origin: string): ToolResult {
  const saved = operation.result as SessionCreationResult | undefined;
  const value: Record<string, unknown> = {
    request_key: operation.clientOperationId,
    operation_id: operation.clientOperationId,
    status: operation.status,
    project_id: operation.target === UNASSIGNED_SCOPE ? null : operation.target,
    ...(saved?.stage ? { stage: saved.stage } : {}),
    ...(saved?.threadId
      ? {
          thread_id: saved.threadId,
          url: new URL(
            `/#notification=${encodeURIComponent(JSON.stringify({ threadId: saved.threadId, projectId: operation.target }))}`,
            origin,
          ).href,
        }
      : {}),
    ...(saved?.deferredTeamId ? { team_id: saved.deferredTeamId, defer_start: true } : {}),
    ...(saved?.turnId ? { turn_id: saved.turnId } : {}),
    ...(saved?.requestedSettings
      ? {
          requested_settings: {
            model: saved.requestedSettings.model,
            reasoning_effort: saved.requestedSettings.reasoningEffort,
            service_tier: saved.requestedSettings.serviceTier,
            inherit_settings: saved.requestedSettings.inheritSettings,
          },
        }
      : {}),
    ...(saved?.confirmedSettings
      ? {
          confirmed_settings: {
            model: saved.confirmedSettings.model,
            reasoning_effort: saved.confirmedSettings.reasoningEffort,
            service_tier: saved.confirmedSettings.serviceTier ?? null,
            service_tier_known: saved.confirmedSettings.serviceTier !== undefined,
          },
        }
      : {}),
    ...(operation.error ? { error: operation.error } : {}),
  };
  return toolResult(value, operation.status === 'failed' || operation.status === 'unknown');
}

/** Protocol-neutral handlers; every mutation goes through the gateway's business services. */
export class CovroTools {
  constructor(
    private readonly service: GatewayService,
    private readonly origin: string,
  ) {}

  listProjects(input: unknown): ToolResult {
    listProjectsInput.parse(input);
    return toolResult({
      projects: this.service.listProjects().map((project) => ({
        project_id: project.id,
        name: project.name,
        path: project.canonicalRoot,
        available: project.available,
        ...(project.error ? { error: project.error } : {}),
      })),
    });
  }

  async createSession(
    input: unknown,
    meta?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    const parsed = managedCreateSessionInput.parse(input);
    let key: string | undefined;
    try {
      key = parsed.request_key ?? operationKey(meta);
      const { model, reasoning_effort, service_tier, inherit_settings } = parsed;
      const selects = [model, reasoning_effort, service_tier, inherit_settings].some(
        (value) => value !== undefined,
      );
      const needsCaller = selects || parsed.defer_start;
      if (needsCaller && !signal)
        throw new AppError(
          'MCP_SESSION_REQUIRED',
          'Model selection and team preparation require a managed session',
          403,
        );
      const caller =
        signal && (needsCaller || (meta?.threadId && meta.callId))
          ? await requireManagedSession(this.service, meta, 'create_session', parsed, signal)
          : undefined;
      const operation = await this.service.createSession(
        parsed.project_id,
        {
          clientOperationId: key,
          ...(parsed.defer_start
            ? {
                deferredMember: {
                  teamId: parsed.team_id!,
                  role: parsed.role!,
                  responsibility: parsed.responsibility!,
                  ...(parsed.resident !== undefined && { resident: parsed.resident }),
                },
              }
            : { prompt: parsed.prompt! }),
          notifications: parsed.notifications,
          ...(selects
            ? {
                modelSelection: {
                  model,
                  reasoningEffort: reasoning_effort,
                  serviceTier: service_tier,
                  inheritSettings: inherit_settings,
                },
              }
            : {}),
        },
        { caller, returnFailure: true },
      );
      const result = receipt(operation, this.origin);
      const saved = operation.result as SessionCreationResult | undefined;
      if (parsed.defer_start && caller && saved?.threadId && operation.status === 'acknowledged') {
        const readiness = await this.service.teams.memberReadiness(
          { ...caller, kind: 'agent' },
          parsed.team_id!,
          saved.threadId,
        );
        return toolResult({ ...result.structuredContent, readiness });
      }
      return result;
    } catch (error) {
      return toolResult(
        {
          ...(key ? { request_key: key } : {}),
          error:
            error instanceof AppError
              ? error.toJSON()
              : { code: 'INTERNAL_ERROR', message: 'Unable to create the session' },
        },
        true,
      );
    }
  }
}
