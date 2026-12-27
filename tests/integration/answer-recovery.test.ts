import { afterEach, expect, it, vi } from 'vitest';
import { asyncQuestionId, encodeQuestionReplies } from '../../src/shared/async-questions';
import { harness, operationId } from './domain-helpers';
import { captureLogger } from '../fixtures/logging';

const contexts: ReturnType<typeof harness>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) {
    await ctx.service.shutdown();
    ctx.close();
  }
});

async function setup() {
  const logs = captureLogger();
  const ctx = harness(logs.logger);
  contexts.push(ctx);
  const create = async () =>
    (
      (await ctx.service.createThread('project', { clientOperationId: operationId() })).result as {
        threadId: string;
      }
    ).threadId;
  const id = await create();
  const source = await create();
  await ctx.service.startTurn(id, { clientOperationId: operationId(), text: 'fixture question' });
  const thread = ctx.codex.threads.get(id)!;
  const turn = thread.turns[0]!;
  turn.items.push({
    type: 'agentMessage',
    delivery: 'async',
    id: 'theme',
    questions: [{ title: 'Select a theme', options: ['Light', 'Dark'] }],
  });
  ctx.codex.emit({ type: 'turn', threadId: id, turn: structuredClone(turn) });
  const target = {
    kind: 'question',
    id: 'theme',
    turnId: turn.id,
    questionId: asyncQuestionId('theme', 0),
    verify: true,
  };
  const answer = {
    questionItemId: target.questionId,
    question: 'Select a theme',
    answer: 'Private answer',
  };
  const steer = (expectedTurnId: string) => ({
    clientOperationId: operationId(),
    expectedTurnId,
    text: encodeQuestionReplies([answer]),
  });
  const agent = () =>
    ctx.service.sendSessionMessage(
      id,
      { clientOperationId: operationId(), message: 'Synthetic follow-up' },
      { threadId: source, turnId: 'source-turn', callId: operationId(), assertCurrent: () => {} },
    );
  return { ...ctx, id, thread, turn, agent, target, answer, steer, logs };
}

it('distinguishes a completed turn from an obsolete target while a session.message turn runs', async () => {
  const { service, codex, store, id, turn, agent, target, steer, logs } = await setup();
  const rejectOld = async () => {
    const input = steer(turn.id);
    await expect(service.steer(id, input)).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    expect(store.get(input.clientOperationId)?.state).toBe('failed');
    expect(store.pendingMessages(id).some((m) => m.id === input.clientOperationId)).toBe(false);
    expect((await service.getThread(id)).questionTracking).toEqual({});
    expect(logs.records).toContainEqual(
      expect.objectContaining({
        event: 'operation.failed',
        operationId: input.clientOperationId,
        uncertain: false,
      }),
    );
  };
  codex.complete(id, turn.id);
  expect(store.activeForThread(id)).toBeUndefined();
  await rejectOld();
  const receipt = await agent();
  const active = store.activeForThread(id)!;
  expect(receipt).toMatchObject({ turnId: active.turnId });
  expect(active.turnId).not.toBe(turn.id);
  expect(active.codexEpoch).toBe(codex.epoch);
  await rejectOld();
  expect(await agent()).toMatchObject({ turnId: active.turnId });
  expect(codex.steers).toBe(1);
  const checked = await service.locateQuestion(id, target);
  expect(checked.turn?.id).toBe(turn.id);
  expect(checked.verified?.activeTurnId).toBe(active.turnId);
  expect(codex.steers).toBe(1);
  const explicit = steer(active.turnId!);
  await service.steer(id, explicit);
  await service.steer(id, explicit);
  expect(codex.steers).toBe(2);
  await expect(service.steer(id, steer(active.turnId!))).rejects.toMatchObject({
    code: 'QUESTION_CONFLICT',
  });
  expect(JSON.stringify(logs.records)).not.toContain('Private answer');
});

it('reads native answers absent from the live projection without changing the writer or dispatching', async () => {
  const { service, codex, thread, id, turn, target, answer } = await setup();
  codex.complete(id, turn.id);
  const before = codex.resumes;
  thread.turns.push({
    id: 'outside',
    threadId: id,
    status: 'completed',
    items: [{ id: 'other', type: 'userMessage', questionReplies: [answer] }],
  });
  const location = await service.locateQuestion(id, target);
  expect(location.replies).toContainEqual(answer);
  expect(codex.resumes).toBe(before);
  expect([codex.starts, codex.steers, codex.replies]).toEqual([1, 0, 0]);
  await expect(service.locateQuestion(id, { ...target, kind: 'action' })).rejects.toMatchObject({
    code: 'QUESTION_EXPIRED',
  });
  await expect(service.locateQuestion(id, { ...target, turnId: 'wrong' })).rejects.toMatchObject({
    code: 'QUESTION_EXPIRED',
  });
  await expect(
    service.startTurn(id, {
      clientOperationId: operationId(),
      text: encodeQuestionReplies([answer]),
    }),
  ).rejects.toMatchObject({ code: 'QUESTION_CONFLICT' });
  expect(codex.starts).toBe(1);
});

it('does not revive a removed question from projection or an incomplete history', async () => {
  const { service, codex, thread, id, turn, target } = await setup();
  codex.complete(id, turn.id);
  vi.spyOn(codex, 'readThread').mockResolvedValueOnce({ ...thread, historyTruncated: true });
  await expect(service.locateQuestion(id, target)).rejects.toMatchObject({
    code: 'RESULT_UNKNOWN',
  });
  turn.items = [];
  await expect(service.locateQuestion(id, target)).rejects.toMatchObject({
    code: 'QUESTION_EXPIRED',
  });
});

it('does not verify another thread, a changed prompt, or a turn without its original marker', async () => {
  const { service, codex, thread, id, target } = await setup();
  const read = vi.spyOn(codex, 'readThread');
  read.mockResolvedValueOnce({ ...structuredClone(thread), id: 'other' });
  await expect(service.locateQuestion(id, target)).rejects.toMatchObject({
    code: 'QUESTION_EXPIRED',
  });
  const changed = structuredClone(thread);
  changed.turns[0]!.items.at(-1)!.questions![0]!.options = ['Changed'];
  read.mockResolvedValueOnce(changed);
  await expect(service.locateQuestion(id, target)).rejects.toMatchObject({
    code: 'QUESTION_EXPIRED',
  });
  const advanced = structuredClone(thread);
  advanced.turns[0]!.status = 'completed';
  advanced.turns.push({ id: 'new-turn', threadId: id, status: 'running', items: [] });
  read.mockResolvedValueOnce(advanced);
  await expect(service.locateQuestion(id, target)).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
  expect(codex.steers).toBe(0);
  expect(codex.resumes).toBe(0);
});
