import type { GlobalDefaultSettings } from '../../shared/global-defaults';

// A manual reload shows the current server values first. Offer only the edits
// from this tab for reapplication, never an older copy of untouched permissions.
export function recoverDefaults(
  before: GlobalDefaultSettings,
  draft: GlobalDefaultSettings,
  current: GlobalDefaultSettings,
): Partial<GlobalDefaultSettings> | undefined {
  const edits: Partial<GlobalDefaultSettings> = {};
  for (const key of ['model', 'reasoningEffort', 'permissionMode'] as const) {
    if (draft[key] !== before[key] && draft[key] !== current[key])
      Object.assign(edits, { [key]: draft[key] });
  }
  return Object.keys(edits).length ? edits : undefined;
}
