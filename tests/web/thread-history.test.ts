import { expect, it } from 'vitest';
import { HistoryWindow, mergeHistoryTurns } from '../../src/web/lib/thread-history';
import type { ThreadView, TurnView } from '../../src/shared/types';
const turn = (id: string, text = id): TurnView => ({
  id,
  threadId: 'one',
  status: 'completed',
  items: [{ id: `item-${id}`, type: 'agentMessage', text }],
});
const page = (ids: string[], cursor: string | null): ThreadView => ({
  id: 'one',
  projectId: 'project',
  cwd: '/',
  source: 'test',
  title: 'test',
  managed: true,
  status: 'idle',
  actions: [],
  turns: ids.map((id) => turn(id)),
  history: { olderCursor: cursor },
});
it('deduplicates boundary turns and corrects status and items from the authoritative turn', () => {
  const corrected = { ...turn('b', 'corrected'), status: 'failed' as const };
  expect(mergeHistoryTurns([turn('a'), turn('b')], [corrected, turn('c')])).toEqual([
    turn('a'),
    corrected,
    turn('c'),
  ]);
});
it('keeps live metadata and new turns when a delayed historical page arrives', () => {
  const window = new HistoryWindow(page(['c', 'd'], 'older'));
  window.update({ ...page(['c', 'd', 'e'], 'older'), status: 'running' });
  window.append('older', page(['a', 'b', 'c'], null));
  expect(window.view.turns.map((turn) => turn.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(window.view.status).toBe('running');
  expect(window.cursor).toBeNull();
  window.append('older', page(['a'], null));
  expect(window.chunks).toHaveLength(1);
});
it('rejects foreign pages and nonadvancing cursors and resets when history becomes complete', () => {
  const window = new HistoryWindow(page(['c'], 'older'));
  expect(() => window.append('older', { ...page(['b'], null), id: 'other' })).toThrow();
  expect(() => window.append('older', page(['b'], 'older'))).toThrow();
  window.append('older', page(['b'], null));
  window.update(page(['c'], null));
  expect(window.view.turns.map((turn) => turn.id)).toEqual(['c']);
});
it('locates turn and item snapshots in their newest authoritative history page', () => {
  const window = new HistoryWindow(page(['d', 'e'], 'recent'));
  window.append('recent', page(['b', 'c', 'd'], 'older'));
  window.append('older', page(['a', 'b'], null));
  expect(window.getHistoryCursor('d')).toBeUndefined();
  expect(window.getHistoryCursor('item-d')).toBeUndefined();
  expect(window.getHistoryCursor('b')).toBe('recent');
  expect(window.getHistoryCursor('item-b')).toBe('recent');
  expect(window.getHistoryCursor('a')).toBe('older');
  expect(window.getHistoryCursor('item-a')).toBe('older');
  expect(window.getHistoryCursor('missing')).toBeUndefined();
});

it.each(['paginated', 'legacy'] as const)(
  'preserves loaded history as turns leave the %s live page',
  (historyMode) => {
    const window = new HistoryWindow({ ...page(['c', 'd'], 'before-c'), historyMode });
    window.append('before-c', page(['a', 'b'], null));
    window.update({ ...page(['d', 'e'], 'before-d'), historyMode });
    window.update({ ...page(['e', 'f'], 'before-e'), historyMode });
    expect(window.view.turns.map((turn) => turn.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(window.cursor).toBeNull();
  },
);

it('keeps the original cursor through live cuts and a delayed first page, including a disjoint image send', () => {
  const window = new HistoryWindow(page(['c', 'd', 'e'], 'before-c'));
  window.update(page(['d', 'e', 'f'], 'before-d'));
  expect(window.cursor).toBe('before-c');
  const next = page(['g'], 'before-g');
  next.history!.previousTurnId = 'f';
  window.update(next);
  window.append('before-c', page(['a', 'b'], null));
  expect(window.view.turns.map((t) => t.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  expect(window.cursor).toBeNull();
  const wider = page(['e', 'f', 'g', 'h'], 'before-e');
  wider.turns[0] = turn('e', 'corrected');
  window.update(wider);
  expect(window.view.turns.map((t) => t.items[0]?.text)).toEqual([
    'a',
    'b',
    'c',
    'd',
    'corrected',
    'f',
    'g',
    'h',
  ]);
  window.update(page(['z'], 'before-z'));
  expect(window.view.turns.map((t) => t.id)).toEqual(['z']);
  expect(window.cursor).toBe('before-z');
});

it('restores matching image submissions without hiding deferred tool data or crossing projects', () => {
  const initial = page(['a', 'b'], null);
  initial.pendingMessages = [
    {
      id: 'send',
      threadId: 'one',
      turnId: 'c',
      status: 'submitted',
      createdAt: 1,
      kind: 'start',
      item: { id: 'pending', type: 'userMessage', clientId: 'send', images: ['image'] },
    },
  ];
  const compact = page(['c'], 'before-c');
  compact.history!.previousTurnId = 'b';
  const last = compact.turns[0]!;
  last.items = [
    { id: 'actual', type: 'userMessage', clientId: 'send', imageCount: 1, deferredImages: 1 },
  ];
  const offline = new HistoryWindow(initial);
  offline.update(compact, true);
  expect(offline.view.turns).toEqual(compact.turns);
  expect(offline.cursor).toBe('before-c');
  const window = new HistoryWindow(initial);
  window.update(compact);
  window.update(compact);
  expect(window.cursor).toBeNull();
  expect(window.view.turns.map((t) => t.id)).toEqual(['a', 'b', 'c']);
  expect(window.view.turns.at(-1)?.items[0]?.images).toEqual(['image']);
  expect(window.view.turns.at(-1)?.items[0]?.deferredImages).toBeUndefined();
  expect(compact.turns[0]?.items[0]?.images).toBeUndefined();
  window.update({ ...compact, turns: [{ ...last, diffDeferred: true }] });
  expect(window.view.turns.at(-1)?.diffDeferred).toBe(true);
  expect(window.view.turns.at(-1)?.items[0]?.images).toEqual(['image']);
  window.update({ ...compact, projectId: 'another' });
  expect(window.view.turns).toEqual(compact.turns);
  for (const patch of [{ clientId: 'different' }, { imageCount: 2, deferredImages: 2 }]) {
    const fresh = new HistoryWindow(initial);
    fresh.update({ ...compact, turns: [{ ...last, items: [{ ...last.items[0]!, ...patch }] }] });
    expect(fresh.view.turns.at(-1)?.items[0]?.deferredImages).toBe(patch.deferredImages ?? 1);
    expect(fresh.view.turns.at(-1)?.items[0]?.images).toBeUndefined();
  }
});
