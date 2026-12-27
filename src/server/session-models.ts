import { AppError } from '../shared/errors.js';
import type {
  RuntimeSettings,
  SessionModelSelection,
  SessionModelSettings,
  ThreadView,
} from '../shared/types.js';

/** Capture only the three selectable values before the first asynchronous provider read. */
export function modelOverrides(
  request: SessionModelSelection,
  thread: ThreadView | undefined,
  turnId: string,
) {
  const source = request.inheritSettings ? thread?.runtimeSettings : undefined;
  const live = thread?.liveSettings?.turnId === turnId ? thread.liveSettings : undefined;
  const model = request.model ?? source?.model;
  const reasoningEffort = request.reasoningEffort ?? source?.reasoningEffort;
  const sourceTier = live?.serviceTier === undefined ? source?.serviceTier : live.serviceTier;
  const tier =
    request.serviceTier !== undefined
      ? request.serviceTier
      : request.inheritSettings
        ? sourceTier
        : undefined;
  if (
    request.inheritSettings &&
    (!source?.modelProvider ||
      !model ||
      !reasoningEffort ||
      tier === undefined ||
      (tier !== null && tier !== 'fast'))
  )
    throw new AppError(
      'MODEL_INHERITANCE_UNAVAILABLE',
      'Cannot confirm the caller model settings. Select them explicitly without inheritance.',
      409,
    );
  return {
    inheritedProvider:
      request.inheritSettings && !request.model ? source?.modelProvider : undefined,
    model,
    reasoningEffort,
    tier,
  };
}

export function selectSessionModel(
  overrides: ReturnType<typeof modelOverrides>,
  {
    settings,
    catalog,
  }: { settings: RuntimeSettings; catalog: NonNullable<RuntimeSettings['modelCatalog']> },
): SessionModelSettings {
  if (overrides.inheritedProvider && overrides.inheritedProvider !== catalog.provider)
    throw new AppError(
      'MODEL_PROVIDER_MISMATCH',
      'The inherited model uses another provider. Choose an explicit target model with list_models.',
      409,
    );
  const id = overrides.model ?? settings.model;
  const selected = catalog.models.find((model) => model.id === id);
  if (!selected)
    throw new AppError(
      'MODEL_UNAVAILABLE',
      'Choose an available model from list_models for this target.',
      409,
    );
  const effort = overrides.reasoningEffort ?? settings.reasoningEffort;
  if (effort != null && !selected.reasoningEfforts.includes(effort))
    throw new AppError(
      'MODEL_EFFORT_UNSUPPORTED',
      'Select a reasoning_effort supported by the target model.',
      409,
    );
  const tier = overrides.tier === undefined ? settings.serviceTier : overrides.tier;
  if (tier != null && (tier !== 'fast' || !selected.serviceTiers?.includes(tier)))
    throw new AppError(
      'MODEL_TIER_UNSUPPORTED',
      'Choose a supported service_tier or pass null to restore standard speed.',
      409,
    );
  return {
    model: selected.id,
    ...(effort == null ? {} : { reasoningEffort: effort }),
    ...(tier === undefined ? {} : { serviceTier: tier }),
  };
}

export function checkCreatedModel(
  confirmed: RuntimeSettings | undefined,
  provider: string,
  selection: SessionModelSettings,
) {
  if (
    !confirmed ||
    confirmed.modelProvider !== provider ||
    confirmed.model !== selection.model ||
    (selection.reasoningEffort !== undefined &&
      confirmed.reasoningEffort !== selection.reasoningEffort) ||
    (selection.serviceTier !== undefined && confirmed.serviceTier !== selection.serviceTier)
  )
    throw new AppError(
      'MODEL_SETTINGS_MISMATCH',
      'Codex did not confirm the selected settings. Inspect the created session before sending a prompt.',
      409,
    );
}
