import { describe, expect, it, vi } from 'vitest';
import type { Operation } from '../../src/shared/types';
import { intent, outgoing } from '../../src/web/lib/message-outbox';
import { MessagePosts } from '../../src/web/lib/message-posts';
import { syncMessageOperations } from '../../src/web/hooks/useMessageOutbox';
import { blocksMessage, blocksTarget } from '../../src/web/lib/operations';

const message = () => outgoing('project', { text: 'same' }, undefined, 'thread');
const receipt = (entry: ReturnType<typeof message>, status: Operation['status']): Operation => ({
  clientOperationId: intent(entry).id,
  kind: intent(entry).operation,
  target: intent(entry).target,
  status,
  createdAt: 1,
  updatedAt: 2,
});

describe('independent browser sends', () => {
  it.each(['acknowledged', 'failed'] as const)(
    'releases only the matching POST on a live %s receipt',
    async (status) => {
      const a = message(),
        b = message();
      const posts = new MessagePosts(),
        events = new EventTarget();
      let fail!: (error: Error) => void;
      const send = vi.fn(
        () =>
          new Promise<Operation>((_, reject) => {
            fail = reject;
          }),
      );
      const first = posts.submit(a, send, events);
      posts.receive(receipt(b, status));
      posts.receive({ ...receipt(a, status), target: 'other' });
      posts.receive(receipt(a, 'dispatching'));
      const live = receipt(a, status);
      posts.receive(live);
      expect(await first).toEqual({ operation: live, live: true });
      const second = posts.submit(b, async () => receipt(b, 'acknowledged'), events);
      fail(new Error('lost HTTP response'));
      posts.receive(receipt(a, 'failed'));
      expect(await second).toEqual({ operation: receipt(b, 'acknowledged'), live: false });
      expect(send).toHaveBeenCalledOnce();
    },
  );
  it('stops waiting on disconnect and never replays on reconnect', async () => {
    const a = message(),
      posts = new MessagePosts(),
      events = new EventTarget();
    const send = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Operation>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
    );
    const sending = posts.submit(a, send, events);
    events.dispatchEvent(new Event('offline'));
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    events.dispatchEvent(new Event('online'));
    posts.receive(receipt(a, 'acknowledged'));
    expect(send).toHaveBeenCalledOnce();
  });
  it('keeps missing messages independent but retains gateway ownership across reload and cross-tab updates', () => {
    const a = message(),
      b = message();
    const missing = syncMessageOperations([], [a, b]);
    expect(missing.every((entry) => !blocksMessage(entry, 'thread'))).toBe(true);
    expect(missing.every((entry) => blocksTarget(entry, 'thread'))).toBe(true);
    const owned = { ...a, phase: 'gateway' as const };
    for (const restored of [[], missing, [{ ...missing[0]!, browserMessage: undefined }]]) {
      const next = syncMessageOperations(restored, [owned, b]);
      expect(blocksMessage(next[0]!, 'thread')).toBe(true);
      expect(blocksMessage(next[1]!, 'thread')).toBe(false);
      expect(syncMessageOperations(next, [owned, b])).toBe(next);
      expect(syncMessageOperations(next, [b])).toEqual([next[1]]);
    }
  });
});
