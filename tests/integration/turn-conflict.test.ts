import { expect, it, vi } from 'vitest';
import { nullLogger } from '../../src/logging/logger.js';
import { harness, operationId } from './domain-helpers.js';

it('distinguishes a mismatched marker from a finished turn without logging request data', async () => {
  const warn = vi.fn();
  const ctx = harness({ ...nullLogger, child: () => ({ ...nullLogger, warn }) });
  try {
    const created = await ctx.service.createThread('project', { clientOperationId: operationId() });
    const { threadId } = created.result as { threadId: string };
    await ctx.service.startTurn(threadId, { clientOperationId: operationId(), text: 'first' });
    const turnId = ctx.store.activeForThread(threadId)!.turnId!;
    const reject = async (expectedTurnId: string) => {
      const id = operationId();
      await expect(
        ctx.service.steer(threadId, {
          clientOperationId: id,
          expectedTurnId,
          text: 'PRIVATE-PROMPT',
        }),
      ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
      expect(ctx.store.get(id)?.state).toBe('failed');
      expect(
        (await ctx.service.getThread(threadId)).pendingMessages?.some((m) => m.id === id),
      ).toBeFalsy();
    };
    await reject('PRIVATE-INVALID-ID');
    expect(warn).toHaveBeenCalledWith('turn.conflict', {
      threadId,
      turnId: undefined,
      state: 'missing',
      reason: 'turn_mismatch',
    });
    ctx.codex.complete(threadId, turnId);
    await reject(turnId);
    expect(warn).toHaveBeenCalledWith('turn.conflict', {
      threadId,
      turnId,
      state: 'completed',
      reason: 'marker_missing',
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE');
  } finally {
    await ctx.service.shutdown();
    ctx.close();
  }
});
