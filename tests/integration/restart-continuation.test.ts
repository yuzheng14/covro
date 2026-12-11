import { afterEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { ServiceRestart } from '../../src/cli/service-restart.js';
import { paths } from '../../src/cli/paths.js';
import { CodexError } from '../../src/codex/transport.js';
import type { ToolOutputTurn } from '../../src/codex/types.js';
import { parseConfig } from '../../src/server/config.js';
import type { RestartContinuation } from '../../src/server/restart-continuation.js';
import type { TurnView } from '../../src/shared/types.js';
import { UpdateManager } from '../../src/updates/manager.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup() {
  const logging = captureLogger();
  const ctx = harness(logging.logger);
  cleanup.push(ctx.close, () => ctx.service.shutdown());
  const created = await ctx.service.createThread('project', { clientOperationId: operationId() });
  const { threadId } = created.result as { threadId: string };
  const started = await ctx.service.startTurn(threadId, {
    clientOperationId: operationId(),
    text: 'Original private user prompt',
  });
  const { turnId } = started.result as { turnId: string };
  const source: RestartContinuation = {
    threadId,
    turnId,
    rootTurnId: 'root-of-original',
    workspaceKey: ctx.store.getThreadLink(threadId)!.cwd,
    operationId: operationId(),
    settings: { model: 'test-model', effort: 'medium', approvalPolicy: 'on-request' },
  };
  return { ...ctx, ...logging, source };
}

it.skipIf(!['darwin', 'linux'].includes(process.platform))(
  'keeps a cancelled booking on key replay after another restart reservation replaces it',
  async () => {
    const { directory, logger, records, service, source } = await setup();
    const configPath = join(directory, 'config.json');
    const location = { ...paths(configPath), state: join(directory, 'state') };
    const config = parseConfig({ dataDir: directory }, configPath);
    const updates = new UpdateManager();
    const shutdown = vi.fn(async () => {});
    const restart = new ServiceRestart(location, logger);
    cleanup.push(() => restart.close());
    await restart.initialize(undefined);
    await restart.attach(config, service, updates, shutdown);
    const id = operationId();
    const capture = vi.fn(() => source);
    const booking = await restart.scheduleManaged(id, source.threadId, capture);
    expect(booking).toMatchObject({ run: { id, phase: 'waiting' }, source });
    expect(await restart.scheduleManaged(id, source.threadId, capture)).toEqual(booking);
    expect(capture).toHaveBeenCalledTimes(1);
    await expect(
      restart.scheduleManaged(operationId(), source.threadId, capture),
    ).rejects.toMatchObject({
      code: 'RESTART_PENDING',
    });
    await restart.cancel(id);
    const otherId = operationId();
    await restart.start({ clientOperationId: otherId, afterId: id });
    await restart.cancel(otherId);
    expect((await restart.scheduleManaged(id, source.threadId, capture)).run.phase).toBe(
      'cancelled',
    );
    expect(capture).toHaveBeenCalledTimes(1);
    expect(shutdown).not.toHaveBeenCalled();
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'restart.scheduled',
        operationId: id,
        threadId: source.threadId,
        turnId: source.turnId,
      }),
    );
    expect(JSON.stringify(records)).not.toContain('Original private user prompt');
  },
);

it('only acknowledges an uncertain continuation using its retained result and never redispatches', async () => {
  const { codex, service, records, source, store } = await setup();
  const { threadId, turnId, operationId: id } = source;
  codex.complete(threadId, turnId);
  codex.reset();
  const native = vi.fn(async (_threadId: string, _turn: ToolOutputTurn): Promise<TurnView> => {
    throw new CodexError('CODEX_TIMEOUT', 'Private transport error', true);
  });
  Object.assign(codex, { startToolOutputTurn: native });
  const restartId = operationId();

  await service.resumeAfterRestart(restartId, source);
  expect(codex.resumes).toBe(1);
  expect(codex.starts).toBe(1);
  expect(await service.restartContinuationReceipt(source)).toMatchObject({ status: 'unknown' });
  expect(store.activeForThread(threadId)?.operationId).toBe(id);
  const call = native.mock.calls[0]![1];
  expect(call).toMatchObject({
    parentTurnId: turnId,
    rootTurnId: source.rootTurnId,
    settings: source.settings,
    turnTrigger: 'covro_restart',
    toolOutput: { retain: true },
  });
  expect(JSON.parse(call.toolOutput.output as string)).toMatchObject({
    operationId: id,
    restartId,
    state: 'succeeded',
  });
  await service.resumeAfterRestart(restartId, source);
  expect(native).toHaveBeenCalledTimes(1);
  expect((await service.getThread(threadId)).pendingMessages).toBeUndefined();

  const history = codex.threads.get(threadId)!;
  const found: TurnView = {
    id: 'native-continuation',
    threadId,
    status: 'completed',
    items: [
      {
        id: 'retained-result',
        type: 'functionCallOutput',
        details: {
          ...call.toolOutput,
          output: JSON.stringify({ state: 'succeeded', operationId: operationId() }),
        },
      },
    ],
  };
  history.turns.push(found);
  codex.reset();
  expect(await service.restartContinuationReceipt(source)).toMatchObject({ status: 'unknown' });
  found.items[0]!.details = call.toolOutput;
  expect(await service.restartContinuationReceipt(source)).toEqual({
    status: 'started',
    turnId: found.id,
  });
  expect(store.activeForThread(threadId)).toBeUndefined();
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'restart.continuation_recovered',
      operationId: id,
      threadId,
      turnId: found.id,
    }),
  );
  expect(JSON.stringify(records)).not.toContain('Private transport error');
  await service.resumeAfterRestart(restartId, source);
  expect(native).toHaveBeenCalledTimes(1);
});
