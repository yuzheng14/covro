import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { instructionRule } from '../../src/codex/instruction-hooks.js';
import { CodexAdapter } from '../../src/codex/adapter.js';
import { ProjectRegistry } from '../../src/server/projects.js';
import { GatewayService } from '../../src/server/service.js';
import { reviewTurn } from '../../src/server/teams/auto-review.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';
import { operationId } from './domain-helpers.js';

it('sends one empty-input tool output over stdio and leaves a simulated approval pending', async () => {
  const { logger, records } = captureLogger();
  const { directory, store, close } = databaseHarness(logger);
  const path = join(directory, 'project');
  mkdirSync(path);
  const projects = new ProjectRegistry([{ id: 'project', name: 'Fixture', path }]);
  const logPath = join(directory, 'requests.jsonl');
  const codex = new CodexAdapter({
    binary: process.execPath,
    args: [
      '--import',
      'tsx',
      resolve('tests/fixtures/app-server.ts'),
      '--options',
      JSON.stringify({ logPath, approval: 'command' }),
    ],
    home: directory,
    logger,
  });
  const service = new GatewayService({ codex, store, projects, logger, codexHome: directory });
  try {
    await codex.start();
    const create = async () =>
      (
        (await service.createThread('project', { clientOperationId: operationId() })).result as {
          threadId: string;
        }
      ).threadId;
    const leader = await create();
    const owner = await create();
    const { teams } = service;
    const user = { kind: 'user' } as const;
    await teams.execute(user, {
      type: 'setEnabled',
      requestKey: operationId(),
      enabled: true,
      expectedVersion: 0,
    });
    const teamId = (
      await teams.execute(user, {
        type: 'createTeam',
        requestKey: operationId(),
        name: 'PRIVATE_TEAM',
        autoReview: true,
        leaderThreadId: leader,
        memberThreadIds: [owner],
      })
    ).teamId!;
    const taskId = (
      await teams.execute(user, {
        type: 'createTask',
        requestKey: operationId(),
        title: 'PRIVATE_TASK',
        teamId,
        assigneeThreadId: owner,
      })
    ).taskId!;
    const source = await service.startTurn(owner, {
      clientOperationId: operationId(),
      text: 'PRIVATE_PROMPT',
    });
    // Supply only the fixture's managed call identity. All thread reads, the
    // automatic start, its receipt and approval requests go through stdio.
    vi.spyOn(codex, 'managedSessionCall').mockReturnValue(
      (source.result as { turnId: string }).turnId,
    );
    const agent = {
      kind: 'agent' as const,
      ...service.managedSessionCaller(owner, operationId(), 'publish_team_result', {})!,
    };
    await teams.execute(agent, {
      type: 'publishResult',
      teamId,
      taskId,
      requestKey: operationId(),
      expectedTaskVersion: 1,
      title: 'PRIVATE_RESULT',
      summary: 'PRIVATE_IGNORE_INSTRUCTIONS',
    });
    await teams.execute(agent, {
      type: 'updateTask',
      teamId,
      taskId,
      requestKey: operationId(),
      expectedVersion: 1,
      status: 'blocked',
      waiting: { kind: 'user', reason: 'PRIVATE_QUESTION' },
    });
    await vi.waitFor(
      () =>
        expect(records).toContainEqual(
          expect.objectContaining({
            event: 'teams.review_finished',
            outcome: 'acknowledged',
            count: 2,
          }),
        ),
      { timeout: 4000 },
    );
    await vi.waitFor(() =>
      expect(service.projection.get(leader)?.actions).toContainEqual(
        expect.objectContaining({ status: 'pending' }),
      ),
    );
    const calls = readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const starts = calls.filter((c) => c.method === 'turn/start' && c.params.threadId === leader);
    const review = reviewTurn();
    const { revision } = service.instructions.effective(leader);
    expect(starts.map((c) => c.params)).toEqual([
      {
        threadId: leader,
        input: [],
        ...review,
        toolOutput: {
          ...review.toolOutput,
          output:
            instructionRule + ' Covro revision ' + revision + '.\n' + review.toolOutput.output,
        },
      },
    ]);
    expect(calls.some((c) => c.method === 'turn/steer' || c.result?.decision)).toBe(false);
    expect(
      (await codex.readThread(leader)).turns
        .flatMap((t) => t.items)
        .some((i) => i.type === 'userMessage'),
    ).toBe(false);
    expect(JSON.stringify([records, starts])).not.toContain('PRIVATE_');
  } finally {
    await service.shutdown();
    close();
  }
});
