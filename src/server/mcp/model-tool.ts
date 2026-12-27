import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AppError } from '../../shared/errors.js';
import type { GatewayService } from '../service.js';
import { requireManagedSession } from './session-context.js';
import { createSessionInput, toolResult } from './tools.js';

const listModelsInput = createSessionInput.pick({ project_id: true });

export function registerModelTool(server: McpServer, service: GatewayService) {
  server.registerTool(
    'list_models',
    {
      description:
        'Read selectable models, reasoning efforts and service tiers for an explicit project_id. For null, defaults are provisional until workspace creation. Catalog defaults and configured values are separate. This query reserves nothing.',
      inputSchema: listModelsInput,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (input, extra) => {
      try {
        const caller = await requireManagedSession(
          service,
          extra._meta,
          'list_models',
          input,
          extra.signal,
        );
        const { scope, settings, catalog } = await service.listManagedModels(
          input.project_id,
          caller,
        );
        return toolResult({
          project_id: input.project_id,
          scope,
          provisional: input.project_id === null,
          configured: {
            model: settings.model,
            reasoning_effort: settings.reasoningEffort,
            service_tier: settings.serviceTier ?? null,
            service_tier_known: settings.serviceTier !== undefined,
          },
          models: catalog.models.map((model) => ({
            model: model.id,
            display_name: model.name,
            reasoning_efforts:
              model.reasoningEffortsKnown === false ? null : model.reasoningEfforts,
            service_tiers: model.serviceTiers?.filter((tier) => tier === 'fast') ?? null,
            is_default: model.isDefault ?? null,
            default_reasoning_effort: model.defaultReasoningEffort ?? null,
            default_service_tier: model.defaultServiceTier ?? null,
          })),
        });
      } catch (error) {
        // Never forward provider diagnostics, filesystem errors or arbitrary details.
        const code = error instanceof AppError ? error.code : 'MODEL_CATALOG_UNAVAILABLE';
        return toolResult(
          {
            error: {
              code,
              message:
                code === 'MCP_SESSION_REQUIRED'
                  ? 'Call from an active Covro-managed session.'
                  : 'Check target access and Codex availability and version, then query again.',
            },
          },
          true,
        );
      }
    },
  );
}
