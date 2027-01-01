import { expect, it } from 'vitest';
import type { Operation } from '../../src/shared/types.js';
import { outgoing } from '../../src/web/lib/message-outbox.js';
import { MessagePosts } from '../../src/web/lib/message-posts.js';
import { deferred, harness, operationId } from './domain-helpers.js';

it('allows B after the live receipt for A without waiting for its lost HTTP response', async () => {
  const ctx = harness();
  const { service, codex } = ctx;
  const http = deferred<Operation>();
  try {
    const created = await service.createThread('project', { clientOperationId: operationId() });
    const { threadId } = created.result as { threadId: string };
    const posts = new MessagePosts();
    const stop = await service.subscribe(threadId, undefined, (event) => {
      if (event.type === 'event' && event.kind === 'operation')
        posts.receive(event.payload as Operation);
    });
    codex.onStart = (id, turn) => codex.complete(id, turn.id);
    const a = outgoing('project', { text: 'same' }, undefined, threadId);
    const b = outgoing('project', { text: 'same' }, undefined, threadId);
    const sent = await posts.submit(
      a,
      async () => {
        await service.startTurn(threadId, { clientOperationId: a.id, text: a.body.text });
        return http.promise;
      },
      new EventTarget(),
    );
    expect(sent).toMatchObject({
      live: true,
      operation: { clientOperationId: a.id, status: 'acknowledged' },
    });
    const second = await service.startTurn(threadId, {
      clientOperationId: b.id,
      text: b.body.text,
    });
    http.reject(new Error('lost response'));
    expect(second.status).toBe('acknowledged');
    expect(codex.starts).toBe(2);
    expect(
      (await service.getThread(threadId)).turns.map((turn) => turn.items[0]?.clientId),
    ).toEqual([a.id, b.id]);
    stop();
  } finally {
    await service.shutdown();
    ctx.close();
  }
});
