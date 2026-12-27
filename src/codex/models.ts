import type { ModelInfo } from '../shared/types.js';
import type { ModelListParams } from './generated/v2/ModelListParams.js';
import type { ModelListResponse } from './generated/v2/ModelListResponse.js';
import { CodexError } from './transport.js';

export type ModelCatalogParams = ModelListParams;

/** Every read reaches Codex, including cache hits there, to recheck managed provider policy. */
export async function readModels(
  request: (params: ModelCatalogParams) => Promise<ModelListResponse>,
  modelProvider?: string,
): Promise<ModelInfo[]> {
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await request({
      limit: 100,
      ...(modelProvider ? { modelProvider } : {}),
      ...(cursor ? { cursor } : {}),
    });
    models.push(
      ...page.data
        .filter((model) => !model.hidden)
        .map((model) => ({
          id: model.model,
          ...(Array.isArray(model.inputModalities)
            ? {
                inputModalities: model.inputModalities.filter((value) =>
                  ['text', 'image', 'audio'].includes(value),
                ),
              }
            : {}),
          name: model.displayName,
          description: model.description,
          reasoningEfforts:
            model.supportedReasoningEfforts?.map((effort) => effort.reasoningEffort) ?? [],
          ...(!model.supportedReasoningEfforts ? { reasoningEffortsKnown: false as const } : {}),
          isDefault: model.isDefault,
          defaultServiceTier:
            model.defaultServiceTier === 'priority' ? 'fast' : model.defaultServiceTier,
          defaultReasoningEffort: model.defaultReasoningEffort,
          serviceTiers: (
            model.serviceTiers?.map((tier) => tier.id) ?? model.additionalSpeedTiers
          )?.map((tier) => (tier === 'priority' ? 'fast' : tier)),
        })),
    );
    cursor = page.nextCursor;
    if (cursor && (seen.has(cursor) || seen.size >= 100))
      throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid model pagination');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return models;
}
