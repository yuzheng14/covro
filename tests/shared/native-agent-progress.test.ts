import { describe, expect, it } from 'vitest';
import { mapItem } from '../../src/codex/mapping.js';
import type { ThreadItem } from '../../src/codex/generated/v2/ThreadItem.js';
import { nativeAgentProgress } from '../../src/shared/native-agent-progress.js';
import type { ItemView } from '../../src/shared/types.js';

type Call = Extract<ThreadItem, { type: 'collabAgentToolCall' }>;
type Activity = Extract<ThreadItem, { type: 'subAgentActivity' }>;
function call(id: string, overrides: Partial<Call> = {}) {
  return mapItem({
    id,
    type: 'collabAgentToolCall',
    tool: 'wait',
    status: 'completed',
    senderThreadId: 'parent',
    receiverThreadIds: ['a'],
    agentsStates: {},
    prompt: 'internal',
    model: null,
    reasoningEffort: null,
    startedAtMs: 1,
    completedAtMs: 100,
    ...overrides,
  });
}
function activity(id: string, kind: Activity['kind'], overrides: Partial<Activity> = {}) {
  return mapItem({
    id,
    type: 'subAgentActivity',
    kind,
    agentThreadId: 'a',
    agentPath: '/root/task',
    model: null,
    reasoningEffort: null,
    ...overrides,
  });
}
const read = (...items: ItemView[]) =>
  nativeAgentProgress({ threadId: 'parent', id: 'turn', items });

describe('native agent progress within one parent turn', () => {
  it('separates a tool receipt from agent completion and ignores repeated or late starts', () => {
    const pending = call('spawn', {
      tool: 'spawnAgent',
      status: 'inProgress',
      receiverThreadIds: [],
    });
    const spawned = call('spawn', {
      tool: 'spawnAgent',
      agentsStates: { a: { status: 'pendingInit', message: null } },
    });
    expect(read(pending)).toEqual([]);
    expect(read(pending, spawned, pending, spawned)).toEqual([
      {
        threadId: 'parent',
        turnId: 'turn',
        agentThreadId: 'a',
        itemIds: ['spawn'],
        status: 'pendingInit',
      },
    ]);
    expect(read(call('wait', { status: 'failed' }))[0]?.status).toBe('unknown');
    expect(read(call('wait', { receiverThreadIds: [] }))).toEqual([]);
  });
  it('keeps each target and explicit outcome distinct in a single wait', () => {
    const wait = call('wait', {
      receiverThreadIds: ['a', 'b', 'c', 'd'],
      status: 'failed',
      agentsStates: {
        a: { status: 'completed', message: 'result' },
        b: { status: 'errored', message: 'error' },
        c: { status: 'interrupted', message: 'not a result' },
        d: { status: 'completed', message: null },
      },
    });
    const base = { threadId: 'parent', turnId: 'turn', itemIds: ['wait'] };
    expect(read(wait, wait)).toEqual([
      { ...base, agentThreadId: 'a', status: 'completed', result: 'result' },
      { ...base, agentThreadId: 'b', status: 'errored', error: 'error' },
      { ...base, agentThreadId: 'c', status: 'interrupted' },
      { ...base, agentThreadId: 'd', status: 'completed' },
    ]);
    expect(
      read(
        call('close', {
          tool: 'closeAgent',
          agentsStates: { a: { status: 'running', message: null } },
        }),
      )[0]?.status,
    ).toBe('unknown');
  });
  it('uses distinct V2 start and end activities and never correlates by path', () => {
    const start = activity('s', 'started', { startedAtMs: 20, completedAtMs: 20 });
    const end = activity('e', 'completed', { startedAtMs: 80, completedAtMs: 82 });
    const other = activity('i', 'interrupted', { agentThreadId: 'b', completedAtMs: 65 });
    const rows = read(start, other, activity('m', 'interacted'), end, start, end);
    expect(rows[0]).toEqual({
      threadId: 'parent',
      turnId: 'turn',
      agentThreadId: 'a',
      agentPath: '/root/task',
      itemIds: ['s', 'm', 'e'],
      status: 'completed',
      durationMs: 62,
    });
    expect(rows[1]).toEqual({
      threadId: 'parent',
      turnId: 'turn',
      agentThreadId: 'b',
      agentPath: '/root/task',
      itemIds: ['i'],
      status: 'interrupted',
    });
    expect(read(start, call('w', { receiverThreadIds: [] }))[0]?.status).toBe('started');
    expect(
      read(start, activity('bad', 'completed', { completedAtMs: 10 }))[0]?.durationMs,
    ).toBeUndefined();
    expect(read(activity('old', 'started'), end)[0]?.durationMs).toBeUndefined();
    expect(
      nativeAgentProgress({ threadId: 'parent', id: 'next', items: [end] })[0]?.durationMs,
    ).toBeUndefined();
  });
  it('ignores malformed, mismatched, compacted and unrelated details', () => {
    const item = activity('s', 'started');
    expect(
      read(
        { ...item, truncated: true },
        { ...item, details: 'truncated' },
        { ...item, id: 'wrong' },
        { ...item, type: 'mcpToolCall' },
        call('foreign', { senderThreadId: 'elsewhere' }),
        activity('missing', 'started', { agentThreadId: '' }),
      ),
    ).toEqual([]);
  });
});
