import { afterEach, expect, it, vi } from 'vitest';
import { realpathSync } from 'node:fs';
import { GatewayService } from '../../src/server/service.js';
import { AppError } from '../../src/shared/errors.js';
import { submittedUserMessage } from '../../src/shared/user-message.js';
import type { TurnView } from '../../src/shared/types.js';
import { deferred, harness, operationId } from './domain-helpers.js';
import { captureLogger } from '../fixtures/logging.js';

const resources: ReturnType<typeof harness>[] = [];
afterEach(async () => {
  for (const ctx of resources.splice(0)) {
    await ctx.service.shutdown();
    ctx.close();
  }
});
async function setup() {
  const logs = captureLogger();
  const ctx = harness(logs.logger);
  resources.push(ctx);
  const created = await ctx.service.createThread('project', { clientOperationId: operationId() });
  const id = (created.result as { threadId: string }).threadId;
  const gate = deferred<TurnView>();
  const entered = deferred<void>();
  const turn: TurnView = { id: 'precompact', threadId: id, status: 'running', items: [] };
  const start = vi.spyOn(ctx.codex, 'startTurn').mockImplementation(async () => {
    const history = ctx.codex.threads.get(id)!;
    history.status = 'running';
    history.turns.push(turn);
    ctx.codex.emit({ type: 'turn', threadId: id, turn: structuredClone(turn) });
    ctx.codex.emit({
      type: 'item',
      threadId: id,
      turnId: turn.id,
      item: { id: 'compact', type: 'contextCompaction', status: 'inProgress' },
    });
    entered.resolve();
    return gate.promise;
  });
  const input = {
    clientOperationId: operationId(),
    text: '继续分析',
    images: ['data:image/png;base64,iVBORw0KGgo='],
  };
  const send = () => ctx.service.startTurn(id, input);
  const echo = (clientId = input.clientOperationId, turnId = turn.id) => {
    const item = { ...submittedUserMessage(clientId, input), id: `native-${clientId}` };
    turn.items.push(item);
    ctx.codex.emit({ type: 'item', threadId: id, turnId, item });
  };
  return { ...ctx, id, gate, entered, turn, start, input, send, echo, logs };
}

it.each([true, false])(
  'keeps the prompt through pre-turn compaction; echo before receipt: %s',
  async (echoFirst) => {
    const ctx = await setup();
    const sending = ctx.send();
    await ctx.entered.promise;
    const view = await ctx.service.getThread(ctx.id);
    expect(view.turns[0]!.items.map((i) => i.type)).toEqual(['contextCompaction']);
    expect(view.pendingMessages).toMatchObject([
      {
        id: ctx.input.clientOperationId,
        turnId: ctx.turn.id,
        status: 'submitting',
        item: { text: ctx.input.text, images: ctx.input.images },
      },
    ]);
    expect(ctx.start).toHaveBeenCalledWith(
      ctx.id,
      realpathSync(ctx.project),
      ctx.input.text,
      undefined,
      ctx.input.images,
      undefined,
      ctx.input.clientOperationId,
    );
    if (echoFirst) ctx.echo();
    ctx.gate.resolve({ ...ctx.turn, items: [] });
    expect((await sending).status).toBe('acknowledged');
    expect((await ctx.service.getThread(ctx.id)).pendingMessages?.[0]?.status).toBe(
      echoFirst ? undefined : 'submitted',
    );
    if (!echoFirst) ctx.echo();
    ctx.echo(); // A duplicate native notification cannot recreate the submission.
    const confirmed = await ctx.service.getThread(ctx.id);
    expect(confirmed.pendingMessages).toBeUndefined();
    expect(confirmed.turns[0]!.items.filter((i) => i.type === 'userMessage')).toHaveLength(1);
    expect(ctx.store.pendingMessages(ctx.id)).toEqual([]);
    expect(ctx.store.get(ctx.input.clientOperationId)).not.toHaveProperty('text');
    const messages = ctx.logs.records.filter(
      (record) =>
        record.operationId === ctx.input.clientOperationId &&
        String(record.event).startsWith('user_message.'),
    );
    expect(messages.map((record) => record.event)).toEqual(
      echoFirst
        ? ['user_message.pending', 'user_message.confirmed']
        : ['user_message.pending', 'user_message.submitted', 'user_message.confirmed'],
    );
    expect(messages).toEqual(messages.map(() => expect.objectContaining({ threadId: ctx.id })));
    expect(messages.at(-1)).toMatchObject({ turnId: ctx.turn.id });
    expect(JSON.stringify(ctx.logs.records)).not.toContain(ctx.input.text);
    expect(JSON.stringify(ctx.logs.records)).not.toContain(ctx.input.images[0]);
  },
);

it('does not confirm by text, an unrelated ID, or a different turn', async () => {
  const ctx = await setup();
  const sending = ctx.send();
  await ctx.entered.promise;
  ctx.echo(operationId());
  ctx.echo(ctx.input.clientOperationId, 'another-turn');
  expect((await ctx.service.getThread(ctx.id)).pendingMessages).toHaveLength(1);
  ctx.gate.resolve({ ...ctx.turn, items: [] });
  await sending;
  const other = await ctx.service.createThread('project', { clientOperationId: operationId() });
  const otherId = (other.result as { threadId: string }).threadId;
  ctx.store.confirmMessage(
    otherId,
    ctx.turn.id,
    submittedUserMessage(ctx.input.clientOperationId, ctx.input),
  );
  expect(ctx.store.pendingMessages(ctx.id)).toHaveLength(1);
  ctx.echo();
  expect((await ctx.service.getThread(ctx.id)).pendingMessages).toBeUndefined();
});

it('recovers persisted content and attachments as unknown without replaying a submission', async () => {
  const ctx = await setup();
  const sending = ctx.send();
  await ctx.entered.promise;
  ctx.gate.resolve({ ...ctx.turn, items: [] });
  await sending;
  await ctx.service.shutdown();
  ctx.codex.ready = true;
  ctx.codex.epoch = 'replacement';
  const restored = new GatewayService({
    store: ctx.store,
    codex: ctx.codex,
    projects: ctx.projects,
  });
  try {
    const view = await restored.getThread(ctx.id);
    expect(view.pendingMessages).toMatchObject([
      { status: 'unknown', item: { text: ctx.input.text, images: ctx.input.images } },
    ]);
    expect(ctx.start).toHaveBeenCalledTimes(1);
    expect(ctx.logs.records.filter((record) => record.event === 'user_message.unknown')).toEqual([
      expect.objectContaining({
        operationId: ctx.input.clientOperationId,
        threadId: ctx.id,
        state: 'unknown',
        reason: 'runtime_recovery',
        level: 40,
      }),
    ]);
    ctx.echo();
    expect((await restored.getThread(ctx.id)).pendingMessages).toBeUndefined();
  } finally {
    await restored.shutdown();
  }
});

it.each([false, true])(
  'retains a rejection across recovery until native confirmation; uncertain=%s',
  async (uncertain) => {
    const ctx = await setup();
    const sending = ctx.send();
    const rejected = expect(sending).rejects.toMatchObject({
      code: uncertain ? 'RESULT_UNKNOWN' : 'CODEX_REQUEST_FAILED',
    });
    await ctx.entered.promise;
    ctx.gate.reject(
      Object.assign(new AppError('CODEX_REQUEST_FAILED', 'PRIVATE_REJECTION', 400), { uncertain }),
    );
    await rejected;
    expect((await ctx.service.getThread(ctx.id)).pendingMessages?.[0]?.status).toBe(
      uncertain ? 'unknown' : 'failed',
    );
    ctx.store.recover();
    expect(ctx.store.pendingMessages(ctx.id)[0]?.status).toBe(uncertain ? 'unknown' : 'failed');
    expect(
      ctx.logs.records.filter(
        (record) =>
          record.event === 'user_message.failed' || record.event === 'user_message.unknown',
      ),
    ).toEqual([
      expect.objectContaining({
        operationId: ctx.input.clientOperationId,
        threadId: ctx.id,
        event: uncertain ? 'user_message.unknown' : 'user_message.failed',
        errorCode: uncertain ? 'RESULT_UNKNOWN' : 'CODEX_REQUEST_FAILED',
        uncertain,
        level: 40,
      }),
    ]);
    expect(JSON.stringify(ctx.logs.records)).not.toContain('PRIVATE_REJECTION');
    ctx.echo();
    expect((await ctx.service.getThread(ctx.id)).pendingMessages).toBeUndefined();
  },
);

it('persists steering with its exact turn and never creates a prompt for empty capacity continuations', async () => {
  const ctx = await setup();
  const sending = ctx.send();
  await ctx.entered.promise;
  ctx.gate.resolve({ ...ctx.turn, items: [] });
  await sending;
  ctx.echo();
  const input = {
    clientOperationId: operationId(),
    expectedTurnId: ctx.turn.id,
    text: '追加要求',
    images: ctx.input.images,
  };
  const steer = vi.spyOn(ctx.codex, 'steerTurn');
  await ctx.service.steer(ctx.id, input);
  expect(steer).toHaveBeenCalledWith(
    ctx.id,
    ctx.turn.id,
    input.text,
    input.images,
    input.clientOperationId,
  );
  expect((await ctx.service.getThread(ctx.id)).pendingMessages).toMatchObject([
    { id: input.clientOperationId, turnId: ctx.turn.id, status: 'submitted' },
  ]);
  ctx.codex.emit({ type: 'turn', threadId: ctx.id, turn: { ...ctx.turn, status: 'interrupted' } });
  expect((await ctx.service.getThread(ctx.id)).pendingMessages?.[0]?.status).toBe('unknown');
  ctx.codex.emit({ type: 'turn', threadId: ctx.id, turn: { ...ctx.turn, status: 'interrupted' } });
  expect(ctx.logs.records.filter((record) => record.event === 'user_message.unknown')).toEqual([
    expect.objectContaining({
      operationId: input.clientOperationId,
      reason: 'turn_finished',
      turnId: ctx.turn.id,
    }),
  ]);
  const emptyId = operationId();
  await ctx.service.startTurn(ctx.id, { clientOperationId: emptyId, text: '' });
  expect(ctx.store.pendingMessages(ctx.id).some((message) => message.id === emptyId)).toBe(false);
});

it('keeps submitted media when the live native receipt omits it', async () => {
  const ctx = await setup();
  const sending = ctx.send();
  await ctx.entered.promise;
  ctx.gate.resolve({ ...ctx.turn, items: [] });
  await sending;
  const item = {
    id: 'native-media',
    type: 'userMessage',
    clientId: ctx.input.clientOperationId,
    text: ctx.input.text,
  };
  ctx.codex.emit({ type: 'item', threadId: ctx.id, turnId: ctx.turn.id, item });
  ctx.codex.emit({ type: 'item', threadId: ctx.id, turnId: ctx.turn.id, item });
  const view = await ctx.service.getThread(ctx.id);
  expect(view.pendingMessages).toBeUndefined();
  expect(view.turns[0]!.items.find((i) => i.id === item.id)).toMatchObject({
    images: ctx.input.images,
    imageCount: 1,
  });
});

it('only one replacement may consume a failed steer, and the original receipt survives', async () => {
  const ctx = await setup();
  const start = ctx.send();
  await ctx.entered.promise;
  ctx.gate.resolve(ctx.turn);
  await start;
  ctx.echo();
  const original = operationId();
  const steer = vi
    .spyOn(ctx.codex, 'steerTurn')
    .mockRejectedValueOnce(new AppError('VIDEO_TOOL_UNAVAILABLE', 'missing', 409));
  const params = { text: 'original', expectedTurnId: ctx.turn.id, clientOperationId: original };
  await expect(ctx.service.steer(ctx.id, params)).rejects.toMatchObject({
    code: 'VIDEO_TOOL_UNAVAILABLE',
  });
  const retry = {
    ...params,
    replaceFailedId: original,
    text: 'edited',
    clientOperationId: operationId(),
  };
  const results = await Promise.allSettled([
    ctx.service.steer(ctx.id, retry),
    ctx.service.steer(ctx.id, { ...retry, clientOperationId: operationId() }),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results).toContainEqual(
    expect.objectContaining({
      status: 'rejected',
      reason: expect.objectContaining({ code: 'FAILED_MESSAGE_CHANGED' }),
    }),
  );
  expect(steer).toHaveBeenCalledTimes(2);
  expect(ctx.store.get(original)?.state).toBe('failed');
  expect(ctx.store.pendingMessages(ctx.id).some((m) => m.id === original)).toBe(false);
  expect(() => ctx.service.deleteFailedMessage(ctx.id, original)).toThrow();
  expect((await ctx.service.steer(ctx.id, params)).status).toBe('failed');
  expect(steer).toHaveBeenCalledTimes(2);
});

it('rejects cross-thread, uncertain and acknowledged operations and rolls back a failed replacement', async () => {
  const ctx = await setup();
  const make = (kind: string, state: 'failed' | 'unknown' | 'submitted') => {
    const id = operationId();
    ctx.store.accept(id, kind, ctx.id, { text: 'copy' });
    ctx.store.dispatch(id, undefined, {
      threadId: ctx.id,
      item: submittedUserMessage(id, { text: 'copy' }),
    });
    if (state === 'submitted') ctx.store.acknowledge(id, {});
    else ctx.store.fail(id, { code: 'ERROR', message: 'not sent' }, state === 'unknown');
    return id;
  };
  const other = (await ctx.service.createThread('project', { clientOperationId: operationId() }))
    .result as { threadId: string };
  const previous = make('turn.start', 'failed');
  const invalid = [
    make('turn.start', 'unknown'),
    make('turn.steer', 'submitted'),
    make('session.message', 'failed'),
  ];
  expect(() => ctx.service.deleteFailedMessage(other.threadId, previous)).toThrow();
  for (const id of invalid) {
    expect(() => ctx.service.deleteFailedMessage(ctx.id, id)).toThrow();
    await expect(
      ctx.service.startTurn(ctx.id, {
        clientOperationId: operationId(),
        text: 'copy',
        replaceFailedId: id,
      }),
    ).rejects.toMatchObject({ code: 'FAILED_MESSAGE_CHANGED' });
  }
  expect(ctx.start).not.toHaveBeenCalled();
  const missing = operationId();
  expect(() =>
    ctx.store.dispatch(
      missing,
      undefined,
      { threadId: ctx.id, item: submittedUserMessage(missing, { text: 'new' }) },
      undefined,
      previous,
    ),
  ).toThrow();
  expect(
    ctx.store
      .pendingMessages(ctx.id)
      .filter((m) => m.recovery)
      .map((m) => m.id),
  ).toEqual([previous]);
  ctx.service.deleteFailedMessage(ctx.id, previous);
  expect(ctx.store.pendingMessages(ctx.id)).toHaveLength(3);
  expect(ctx.store.get(previous)?.state).toBe('failed');
});

async function interruptedSteer() {
  const ctx = await setup();
  const start = ctx.send();
  await ctx.entered.promise;
  ctx.gate.resolve(ctx.turn);
  await start;
  ctx.echo();
  const id = operationId();
  await ctx.service.steer(ctx.id, {
    clientOperationId: id,
    text: 'same text',
    expectedTurnId: ctx.turn.id,
  });
  ctx.turn.status = 'interrupted';
  ctx.codex.threads.get(ctx.id)!.status = 'idle';
  ctx.codex.emit({ type: 'turn', threadId: ctx.id, turn: structuredClone(ctx.turn) });
  const replaceInterrupted = { id, turnId: ctx.turn.id, confirmDuplicate: true as const };
  return {
    ...ctx,
    replaceInterrupted,
    retry: () =>
      ctx.service.startTurn(ctx.id, {
        clientOperationId: operationId(),
        text: 'same text',
        replaceInterrupted,
      }),
  };
}

it('consumes only the exact interrupted steer, even when two tabs race and the new send fails', async () => {
  const ctx = await interruptedSteer();
  const { id } = ctx.replaceInterrupted;
  await expect(ctx.service.dismissInterruptedMessage(ctx.id, id, 'wrong')).rejects.toMatchObject({
    status: 409,
  });
  expect((await ctx.service.getThread(ctx.id)).pendingMessages).toMatchObject([
    { id, interrupted: true, status: 'unknown' },
  ]);
  ctx.start.mockRejectedValueOnce(new AppError('VIDEO_TOOL_UNAVAILABLE', 'not available', 409));
  await Promise.allSettled([ctx.retry(), ctx.retry()]);
  expect(ctx.start).toHaveBeenCalledTimes(2);
  expect(ctx.store.pendingMessages(ctx.id)).toMatchObject([
    { status: 'failed', recovery: 'server' },
  ]);
  expect(ctx.store.get(id)?.state).toBe('acknowledged');
});
it('accepts a late native client ID from older history instead of dispatching twice', async () => {
  const ctx = await interruptedSteer();
  const { id } = ctx.replaceInterrupted;
  ctx.turn.items.push(submittedUserMessage(id, { text: 'same text' }));
  const history = await ctx.codex.readThread(ctx.id);
  const readThreadPage = vi.fn(async (_id: string, cursor?: string) =>
    cursor ? history : { ...history, turns: [], history: { olderCursor: 'older' } },
  );
  Object.assign(ctx.codex, { readThreadPage });
  await expect(ctx.retry()).rejects.toMatchObject({ code: 'INTERRUPTED_MESSAGE_CHANGED' });
  expect(readThreadPage).toHaveBeenCalledTimes(2);
  expect(ctx.store.pendingMessages(ctx.id)).toEqual([]);
  expect(ctx.start).toHaveBeenCalledTimes(1);
  expect(
    (await ctx.service.getThread(ctx.id)).turns[0]?.items.some((item) => item.clientId === id),
  ).toBe(true);
});
it('declines unknown outcomes without interruption evidence and never infers identity by text', async () => {
  const ctx = await interruptedSteer();
  const { id, turnId } = ctx.replaceInterrupted;
  ctx.turn.status = 'completed';
  await expect(ctx.service.dismissInterruptedMessage(ctx.id, id, turnId)).rejects.toMatchObject({
    code: 'INTERRUPTED_MESSAGE_CHANGED',
  });
  ctx.turn.status = 'interrupted';
  ctx.turn.items.push(submittedUserMessage(operationId(), { text: 'same text' }));
  await ctx.service.dismissInterruptedMessage(ctx.id, id, turnId);
  await expect(ctx.retry()).rejects.toMatchObject({ code: 'INTERRUPTED_MESSAGE_CHANGED' });
  expect(ctx.store.get(id)?.state).toBe('acknowledged');
  expect(ctx.start).toHaveBeenCalledTimes(1);
});
