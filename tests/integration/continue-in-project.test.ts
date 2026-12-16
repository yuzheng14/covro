import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';
import { GatewayService } from '../../src/server/service.js';
import type { ThreadView } from '../../src/shared/types.js';

const resources: ReturnType<typeof harness>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const ctx of resources.splice(0)) {
    await ctx.service.shutdown();
    ctx.close();
  }
});

async function example(projectId: string | null = 'project') {
  const logs = captureLogger();
  const ctx = harness(logs.logger, { withUnassigned: true });
  resources.push(ctx);
  const { service, codex, directory } = ctx;
  const op = await service.createThread(projectId, { clientOperationId: operationId() });
  const id = (op.result as { threadId: string }).threadId;
  await service.startTurn(id, { clientOperationId: operationId(), text: 'private-history' });
  codex.complete(id, 'turn-1');
  await service.renameThread(id, { name: 'private-title', clientOperationId: operationId() });
  const path = join(directory, 'private-target');
  mkdirSync(path);
  const target = service.addProject({ path, name: 'private-name' });
  const input = { clientOperationId: operationId(), targetProjectId: target.id };
  return { ctx, id, logs, path, target, input };
}

it.each([null, 'project'])(
  'continues from %s without transferring file grants, loops or active work',
  async (projectId) => {
    const { ctx, id, logs, path, target, input } = await example(projectId);
    const { service, store, codex } = ctx;
    const source = await service.getThread(id);
    const file = join(source.cwd, 'private.md');
    writeFileSync(file, 'only at source');
    writeFileSync(join(path, 'target.md'), 'only at target');
    await service.createSessionLoop(id, {
      clientOperationId: operationId(),
      intervalMs: 60000,
      prompt: 'private-loop',
    });
    await service.startTurn(id, { clientOperationId: operationId(), text: 'still busy' });
    const marker = store.activeForThread(id);
    const before = structuredClone(service.projection.get(id));
    const link = store.getThreadLink(id);
    const receipt = await service.continueInProject(id, input);
    expect(receipt).toMatchObject({
      kind: 'thread.continue',
      status: 'acknowledged',
      result: { threadId: 'fork-1', forkedFromId: id, projectId: target.id },
    });
    expect(await service.continueInProject(id, input)).toEqual(receipt);
    expect(store.activeForThread(id)).toEqual(marker);
    expect(service.projection.get(id)).toEqual(before);
    expect(store.getThreadLink(id)).toEqual(link);
    expect(codex).toMatchObject({ forks: 1, interrupts: 0, resumes: 0 });
    expect(await service.listSessionLoops(id)).toHaveLength(1);
    expect(await service.listSessionLoops('fork-1')).toEqual([]);
    expect(store.activeForThread('fork-1')).toBeUndefined();
    expect(readdirSync(path)).toEqual(['target.md']);
    expect(readFileSync(file, 'utf8')).toBe('only at source');
    if (projectId === null) {
      expect(readdirSync(join(ctx.directory, 'workspaces'))).toHaveLength(1);
      await expect(service.getThreadMarkdown('fork-1', file)).rejects.toMatchObject({
        code: 'MARKDOWN_OUTSIDE_PROJECT',
      });
    }
    expect(await service.getThreadMarkdown('fork-1', 'target.md')).toMatchObject({
      content: 'only at target',
    });
    expect(logs.records).toContainEqual(
      expect.objectContaining({
        event: 'thread.continued',
        threadId: 'fork-1',
        sourceThreadId: id,
        operationId: input.clientOperationId,
      }),
    );
    expect(JSON.stringify(logs.records)).not.toMatch(/private-|only at|still busy/);
    await service.shutdown();
    codex.ready = true;
    codex.epoch = 'restarted';
    ctx.service = new GatewayService({
      store,
      codex,
      projects: ctx.projects,
      workspacesRoot: join(ctx.directory, 'workspaces'),
    });
    expect((await ctx.service.listThreads(target.id)).data.map((row) => row.id)).toEqual([
      'fork-1',
    ]);
    expect((await ctx.service.listThreads(projectId)).data.map((row) => row.id)).toEqual([id]);
    expect(await ctx.service.getThread('fork-1')).toMatchObject({
      title: 'private-title',
      cwd: target.canonicalRoot,
      projectId: target.id,
      turns: [{ items: [{ text: 'private-history' }] }, { status: 'interrupted' }],
    });
    expect(await ctx.service.continueInProject(id, input)).toEqual(receipt);
    expect(codex.forks).toBe(1);
  },
);

it.each(['removed', 'same', 'retargeted', 'during-config', 'source-removed'])(
  'rejects %s before dispatch',
  async (scenario) => {
    const { ctx, id, logs, path, target, input } = await example();
    const { service, codex, store } = ctx;
    const replace = () => {
      renameSync(path, path + '-previous');
      symlinkSync(ctx.project, path);
    };
    if (scenario === 'removed') service.removeProject(target.id);
    if (scenario === 'source-removed') service.removeProject('project');
    if (scenario === 'same') input.targetProjectId = 'project';
    if (scenario === 'retargeted') replace();
    if (scenario === 'during-config') {
      const fork = codex.forkThread.bind(codex);
      vi.spyOn(codex, 'forkThread').mockImplementationOnce(async (...args) => {
        replace();
        return fork(...args);
      });
    }
    const dispatch = vi.spyOn(store, 'dispatch');
    await expect(service.continueInProject(id, input)).rejects.toMatchObject({
      code: expect.stringMatching(/^PROJECT_/),
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(codex.forks).toBe(0);
    expect(logs.records).toContainEqual(
      expect.objectContaining({
        event: 'operation.failed',
        state: 'failed',
        sourceThreadId: id,
        operationId: input.clientOperationId,
      }),
    );
    expect(JSON.stringify(logs.records)).not.toContain('private-');
  },
);

it.each([
  'lost',
  'wrong-id',
  'title',
  'nested',
  'missing-history',
  'changed-after-dispatch',
  'reset',
])('holds a %s receipt without replay or binding', async (scenario) => {
  const { ctx, id, logs, path, target, input } = await example();
  const { service, codex, store } = ctx;
  const before = store.getThreadLink(id);
  const gate = deferred<ThreadView>();
  const dispatched = deferred<void>();
  const fork = vi
    .spyOn(codex, 'forkThread')
    .mockImplementationOnce(async (_id, _cwd, _settings, options) => {
      options!.beforeProjectFork!();
      dispatched.resolve();
      return gate.promise;
    });
  const pending = service.continueInProject(id, input);
  await dispatched.promise;
  expect((await service.continueInProject(id, input)).status).toBe('dispatching');
  await expect(
    service.continueInProject(id, { ...input, targetProjectId: 'project' }),
  ).rejects.toMatchObject({ code: 'OPERATION_CONFLICT' });
  expect(() => service.removeProject(target.id)).toThrow(
    expect.objectContaining({ code: 'PROJECT_BUSY' }),
  );
  const result = { ...(await codex.readThread(id)), cwd: path, id: 'copy', forkedFromId: id };
  if (scenario === 'wrong-id') result.id = id;
  if (scenario === 'title') result.title = 'changed';
  if (scenario === 'missing-history') result.turns = [];
  if (scenario === 'nested') {
    result.cwd = join(path, 'nested');
    mkdirSync(result.cwd);
  }
  if (scenario === 'changed-after-dispatch') renameSync(path, path + '-previous');
  if (scenario === 'reset') codex.reset();
  if (scenario === 'lost') gate.reject(new Error('private-error'));
  else gate.resolve(result);
  await expect(pending).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
  expect((await service.continueInProject(id, input)).status).toBe('unknown');
  expect(fork).toHaveBeenCalledTimes(1);
  expect(store.getThreadLink('copy')).toBeUndefined();
  expect(store.getThreadLink(id)?.projectId).toBe(before?.projectId);
  expect(logs.records).toContainEqual(
    expect.objectContaining({
      event: 'operation.failed',
      state: 'unknown',
      uncertain: true,
      sourceThreadId: id,
      operationId: input.clientOperationId,
    }),
  );
  expect(JSON.stringify(logs.records)).not.toContain('private-');
});
