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
  expect(preview.items[1]?.output).toBe('');
  expect(turn.items[0]?.images?.[0]).toHaveLength(300000);
  expect(preview.items[1]?.outputDeferred).toBe(true);
  expect(preview.items[0]?.deferredImages).toBe(1);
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

it('never cuts the newest prompt or reply to meet a soft byte target', () => {
  const source = fixture(2, '正文'.repeat(50000) + '结论');
  source.turns[1]!.items.unshift({ type: 'userMessage', id: 'u', text: '题目'.repeat(30000) });
  const result = recentHistory(source, 'epoch');
  expect(result.turns).toEqual(source.turns.slice(-1));
  expect(result.history?.olderCursor).toBeTruthy();
});

it('keeps six turns after removing heavy fields, including tiny image and patch bodies', () => {
  const source = fixture(7, '正文');
  const turn = source.turns.at(-1)!;
  turn.diff = 'large'.repeat(50000);
  turn.items.push(
    { id: 'photo', type: 'userMessage', images: ['a', 'b'], text: '提问' },
    { id: 'cmd', type: 'commandExecution', output: 'OK' },
    { id: 'change', type: 'fileChange', changes: [{ path: 'a', kind: 'update', diff: 'patch' }] },
    {
      id: 'tool',
      type: 'mcpToolCall',
      details: {
        tool: 'read',
        server: 'fixture',
        arguments: { secret: 'private' },
        result: 'x'.repeat(500000),
      },
    },
  );
  const compact = recentHistory(source, 'epoch', 'live');
  expect(compact.turns).toHaveLength(6);
  const latest = compact.turns.at(-1)!;
  expect(latest.diffDeferred).toBe(true);
  expect(latest.diff).toBeUndefined();
  expect(latest.items[1]).toMatchObject({ imageCount: 2, deferredImages: 2, text: '提问' });
  expect(latest.items[2]).toMatchObject({ outputDeferred: true, output: '' });
  expect(latest.items[3]?.changePaths).toEqual(['a']);
  expect(latest.items[3]?.changes).toBeUndefined();
  expect(latest.items[4]).toMatchObject({
    outputDeferred: true,
    details: { tool: 'read', server: 'fixture' },
  });
  expect(JSON.stringify(compact)).not.toContain('private');
  expect(Buffer.byteLength(JSON.stringify(compact))).toBeLessThan(RECENT_HISTORY_BYTES);
});

it('keeps the latest child failure in a compact turn without forwarding the wait payload', () => {
  const source = fixture(1, 'text');
  const turn = source.turns[0]!;
  for (const id of ['start', 'wait']) {
    turn.items.push({
      id,
      type: 'collabAgentToolCall',
      details: {
        id,
        type: 'collabAgentToolCall',
        senderThreadId: turn.threadId,
        receiverThreadIds: ['worker'],
        status: 'completed',
        tool: id,
        prompt: 'PRIVATE_PROMPT',
        agentsStates: {
          worker:
            id === 'start'
              ? { status: 'running' }
              : {
                  status: 'errored',
                  message: 'missing input ' + 'x'.repeat(200000) + 'PRIVATE_TAIL',
                },
        },
      },
    });
  }
  const recent = recentHistory(source, 'epoch');
  const row = recent.turns[0]!.nativeAgents;
  expect(row).toHaveLength(1);
  expect(row![0]).toMatchObject({ agentThreadId: 'worker', itemIds: ['wait'], status: 'errored' });
  expect(row![0]!.error).toMatch(/^missing input .{242}…$/);
  expect(JSON.stringify(recent)).not.toMatch(/PRIVATE_PROMPT|PRIVATE_TAIL|agentsStates/);
  expect(recentHistory(recent, 'epoch').turns[0]?.nativeAgents).toEqual(row);
  expect(turn.nativeAgents).toBeUndefined();
});
