import { expect, it } from 'vitest';
import { recentHistory, RECENT_HISTORY_BYTES } from '../../src/server/recent-history.js';
import type { ThreadView } from '../../src/shared/types.js';
import { retainedPosition } from '../../src/codex/history-cursor.js';

function fixture(count: number, text: string): ThreadView {
  return {
    id: 'one',
    projectId: 'project',
    cwd: '/',
    source: 'test',
    title: 'session',
    managed: true,
    status: 'idle',
    actions: [],
    turns: Array.from({ length: count }, (_, i) => ({
      id: String(i),
      threadId: 'one',
      status: 'completed',
      items: [{ type: 'agentMessage', id: 'a', text }],
    })),
  };
}

it('counts UTF-8 bytes and anchors older history immediately before the retained suffix', () => {
  const source = fixture(18, '界'.repeat(16000));
  const recent = recentHistory(source, 'epoch');
  expect(recent.turns.map((t) => t.id)).toEqual(['16', '17']);
  expect(Buffer.byteLength(JSON.stringify(recent))).toBeLessThanOrEqual(RECENT_HISTORY_BYTES);
  expect(retainedPosition(recent.history!.olderCursor!, 'one', 'epoch')).toEqual({
    beforeRetainedTurnId: '16',
  });
  expect(source.turns).toHaveLength(18);
  expect(recentHistory(fixture(2, 'hello'), 'epoch').turns).toHaveLength(2);
});

it('preserves controls, pending questions and stream offsets while deferring large media and tools', () => {
  const source = fixture(1, '最新消息');
  const turn = source.turns[0]!;
  turn.status = 'waitingInput';
  turn.items.unshift(
    { type: 'userMessage', id: 'u', text: '看图', images: ['a'.repeat(300000)] },
    { type: 'commandExecution', id: 'cmd', status: 'completed', output: 'x'.repeat(300000) },
    { type: 'requestUserInput', id: 'q', questions: [{ title: '确认？', options: null }] },
  );
  const result = recentHistory(source, 'epoch');
  const preview = result.turns[0]!;
  expect(preview.status).toBe(turn.status);
  expect(preview.items[2]).toEqual(turn.items[2]);
  expect(preview.items[3]).toEqual(turn.items[3]);
  expect(preview.items[0]?.images).toBeUndefined();
  expect(preview.items[1]?.output).toBeUndefined();
  expect(turn.items[0]?.images?.[0]).toHaveLength(300000);
  expect(retainedPosition(preview.detailsCursor!, 'one', 'epoch')).toEqual({ retainedTurnId: '0' });
  expect(retainedPosition(preview.detailsCursor!, 'other', 'epoch')).toBeUndefined();
  expect(retainedPosition(preview.detailsCursor!, 'one', 'new')).toBeUndefined();
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(RECENT_HISTORY_BYTES);
});

it('uses retained positions across a second cut on a legacy fallback', () => {
  const source = fixture(10, '界'.repeat(16000));
  source.historyMode = 'paginated';
  const recent = recentHistory(source, 'epoch');
  const smaller = recentHistory({ ...recent, title: 'a'.repeat(50000) }, 'epoch');
  expect(retainedPosition(smaller.history!.olderCursor!, 'one', 'epoch')).toEqual({
    beforeRetainedTurnId: '9',
  });
});

it('keeps a readable tail of a single oversized answer', () => {
  const source = fixture(1, '大'.repeat(100000) + '结论');
  const result = recentHistory(source, 'epoch');
  expect(result.turns[0]?.items[0]?.text).toMatch(/结论$/);
  expect(result.turns[0]?.detailsCursor).toBeTruthy();
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(RECENT_HISTORY_BYTES);
});

it('keeps pending images outside the live history budget and identifies image-only previews', () => {
  const source = fixture(3, 'previous');
  const item = {
    id: 'photo',
    type: 'userMessage',
    clientId: 'send',
    text: 'question',
    images: ['a'.repeat(200000)],
  };
  source.pendingMessages = [
    { id: 'send', createdAt: 1, kind: 'start', status: 'submitting', threadId: source.id, item },
  ];
  const live = recentHistory(source, 'epoch', 'live');
  expect(live.turns).toEqual(source.turns);
  delete source.pendingMessages;
  source.turns.push({
    id: '3',
    threadId: source.id,
    status: 'running',
    items: [item, { id: 'cmd', type: 'commandExecution', status: 'completed', output: 'OK' }],
  });
  const compact = recentHistory(source, 'epoch', 'live');
  expect(compact.history?.previousTurnId).toBe('2');
  expect(compact.turns).toHaveLength(1);
  expect(compact.turns[0]?.detailsImagesOnly).toBe(true);
  expect(compact.turns[0]?.items[0]?.imageCount).toBe(1);
  expect(compact.turns[0]?.items[1]?.output).toBe('OK');
  expect(retainedPosition(compact.turns[0]!.detailsCursor!, source.id, 'epoch')).toEqual({
    retainedTurnId: '3',
  });
  expect(Buffer.byteLength(JSON.stringify(recentHistory(source, 'epoch')))).toBeLessThan(
    RECENT_HISTORY_BYTES,
  );
  source.turns[3]!.diff = 'large'.repeat(50000);
  expect(recentHistory(source, 'epoch', 'live').turns[0]?.detailsImagesOnly).toBeUndefined();
});
