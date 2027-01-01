import { expect, it } from 'vitest';
import { recoverDefaults } from '../../src/web/lib/recover-defaults';

const before = { model: 'a', reasoningEffort: 'medium', permissionMode: 'ask' } as const;
it('leaves simultaneous changes to other defaults alone and retains explicit resets', () => {
  const draft = { ...before, model: 'b', reasoningEffort: null };
  const current = { ...before, model: 'c', permissionMode: 'read-only' } as const;
  const edits = recoverDefaults(before, draft, current);
  expect(edits).toEqual({ model: 'b', reasoningEffort: null });
  expect({ ...current, ...edits }).toEqual({ ...draft, permissionMode: 'read-only' });
});
it('does not offer a repeat write when a lost receipt is confirmed by a read', () => {
  const draft = { ...before, permissionMode: null };
  expect(recoverDefaults(before, draft, { ...draft, model: 'c' })).toBeUndefined();
});
