import { describe, it, expect, vi } from 'vitest';
import type { Operation, ThreadView } from '../../src/shared/types';
import {
  MessageOutbox,
  outgoing,
  bubble,
  nextAttempt,
  intent,
} from '../../src/web/lib/message-outbox';
import {
  blocksMessage,
  blocksTarget,
  saveOperations,
  readOperations,
} from '../../src/web/lib/operations';

function fixture() {
  const data = new Map<string, string>();
  const storage = {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear(),
  };
  const warn = vi.fn();
  function open(scope = 'instance') {
    const box = new MessageOutbox(scope, () => {}, warn, storage);
    box.load();
    return box;
  }
  return { open, data, storage, warn };
}
const message = () =>
  outgoing('project', { text: 'same', expectedTurnId: 'original' }, undefined, 'thread');
const receipt = (id: string, status: Operation['status']): Operation => ({
  clientOperationId: id,
  status,
  kind: 'turn.steer',
  target: 'thread',
  createdAt: 1,
  updatedAt: 2,
});
describe('recoverable browser messages', () => {
  it('merges by identity and owner across tabs, never by text', () => {
    const { open } = fixture();
    const a = message(),
      b = message(),
      box = open();
    box.put(a);
    box.put(b);
    expect(open('other').all()).toEqual([]);
    const tab = open();
    expect(nextAttempt(tab.get(a.id)!)).toEqual(a);
    for (const id of ['other', 'thread']) {
      box.observe({
        id,
        projectId: 'project',
        turns: [{ id: 'original', items: [bubble(b).item] }],
      } as ThreadView);
      expect(box.all()).toHaveLength(id === 'thread' ? 1 : 2);
    }
    expect(tab.put({ ...b, phase: 'rejected' }, tab.get(b.id))).toBe(false);
    expect(open().all()).toEqual([a]);
    box.observe({
      id: 'thread',
      projectId: 'project',
      turns: [],
      pendingMessages: [{ ...bubble(a), recovery: 'server' }],
    } as unknown as ThreadView);
    expect(open().all()).toEqual([]);
  });
  it('honors replay status, rejects unrelated receipts and rotates only definite failures and edits', () => {
    const { open } = fixture(),
      box = open(),
      a = message();
    box.put(a);
    box.receive({ ...receipt(a.id, 'acknowledged'), target: 'other' });
    expect(box.get(a.id)).toBe(a);
    box.receive(receipt(a.id, 'dispatching'));
    expect(open().get(a.id)?.phase).toBe('gateway');
    box.receive(receipt(a.id, 'failed'));
    const failed = open().get(a.id)!;
    expect(failed.phase).toBe('rejected');
    expect(nextAttempt(failed).id).toBe(nextAttempt(open().get(a.id)!).id);
    expect(nextAttempt(failed).id).not.toBe(a.id);
    const edit = nextAttempt(a, { body: { text: 'edit' } });
    expect(edit.id).not.toBe(a.id);
    expect(edit.body).toEqual({ text: 'edit' });
    box.put(edit, box.get(a.id));
    box.receive(receipt(a.id, 'acknowledged'));
    expect(open().all()).toEqual([edit]);
  });
  it('moves only the first request from creation to a manual send', () => {
    const { open } = fixture(),
      box = open(),
      creationId = crypto.randomUUID();
    const a = outgoing(
      'project',
      { text: 'first', settings: { model: 'm' } },
      undefined,
      undefined,
      creationId,
    );
    box.put(a);
    expect(intent(nextAttempt(open().get(a.id)!)).id).toBe(creationId);
    box.receive({
      ...receipt(creationId, 'acknowledged'),
      target: 'project',
      kind: 'thread.create',
      result: { threadId: 'thread' },
    });
    const staged = open().get(a.id)!;
    expect(staged.phase).toBe('ready');
    expect(intent(nextAttempt(staged))).toMatchObject({ id: a.id, kind: 'send', target: 'thread' });
    expect(staged.body).toEqual(a.body);
  });
  it('bounds storage, ignores corruption and keeps a visible copy on quota errors', () => {
    const { open, data, warn, storage } = fixture();
    const box = open();
    box.put({ ...message(), createdAt: Date.now() - 8 * 86400000 });
    box.put(message());
    data.set([...data.keys()][1]!, '{');
    expect(open().all()).toEqual([]);
    expect(data.size).toBe(0);
    storage.setItem = () => {
      throw new Error('quota');
    };
    const a = message();
    box.put(a);
    expect(warn).toHaveBeenCalled();
    expect(box.get(a.id)).toBe(a);
  });
  it('allows only a steer on the matching active execution after a missing start receipt', () => {
    const known = {
      clientOperationId: 'start',
      kind: 'send',
      target: 'thread',
      createdAt: 1,
      status: 'unknown' as const,
      executionKnown: true,
    };
    const execution = {
      operationId: 'start',
      threadId: 'thread',
      turnId: 'turn',
      workspaceKey: 'workspace',
      codexEpoch: 'epoch',
      ended: false,
    };
    expect(blocksMessage(known, 'thread', execution)).toBe(false);
    expect(blocksMessage(known, 'thread')).toBe(true);
    expect(blocksMessage(known, 'thread', { ...execution, ended: true })).toBe(true);
    expect(blocksMessage(known, 'thread', { ...execution, operationId: 'other' })).toBe(true);
    expect(blocksMessage({ ...known, questionReply: true }, 'thread', execution)).toBe(true);
  });
  it('never relaxes execution, answer or non-message locks, even with the v1 index', () => {
    const { storage } = fixture();
    const a = message();
    const entry = {
      clientOperationId: a.id,
      target: 'thread',
      kind: 'send',
      createdAt: 1,
      status: 'unknown' as const,
    };
    saveOperations(
      [
        entry,
        { ...entry, clientOperationId: 'reply', questionReply: true },
        { ...entry, clientOperationId: 'first', kind: 'create', browserMessage: true },
      ],
      storage,
    );
    const entries = readOperations(storage);
    expect(entries).toHaveLength(2);
    expect(blocksMessage(entries[0]!, 'thread')).toBe(false);
    expect(blocksTarget(entry, 'thread')).toBe(true);
    for (const item of [
      entries[1]!,
      { ...entry, kind: 'create' },
      { ...entry, kind: 'resolve' },
      { ...entry, executionKnown: true },
      { ...entry, operation: receipt(a.id, 'unknown') },
    ])
      expect(blocksMessage(item, 'thread')).toBe(true);
  });
});

it('keeps an in-memory submission across late instance confirmation and binds only once known', () => {
  const { storage, warn, open } = fixture();
  const box = new MessageOutbox(undefined, () => {}, warn);
  const first = message();
  box.put(first);
  expect(warn).toHaveBeenCalled();
  box.bind('instance', storage);
  box.load();
  expect(box.get(first.id)).toEqual(first);
  expect(open().get(first.id)).toEqual(first);
  box.bind('other', storage);
  box.load();
  expect(open('other').all()).toEqual([]);
  box.receive(receipt(first.id, 'acknowledged'));
  expect(box.all()).toEqual([]);
});
