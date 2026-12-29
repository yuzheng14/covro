import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase } from '../../src/server/db/index.js';
import { migrateSqlite, readMigrations } from '../../src/server/db/history.js';
import { defaultMigrationsFolder, migrateDatabase } from '../../src/server/db/migrate.js';
import { OperationStore } from '../../src/server/db/operations.js';
import { GatewayService } from '../../src/server/service.js';
import { ProjectRegistry } from '../../src/server/projects.js';
import { DomainCodex, operationId } from './domain-helpers.js';

it('keeps shared Codex home and project rules intact across two gateways, a cold restore and an upgrade', async () => {
  const root = mkdtempSync(join(tmpdir(), 'covro-isolated-'));
  const codexHome = join(root, 'shared');
  const project = join(root, 'project');
  mkdirSync(codexHome);
  mkdirSync(project);
  writeFileSync(join(codexHome, 'AGENTS.md'), 'global');
  writeFileSync(join(project, 'AGENTS.md'), 'project');
  const sqlite = (data: string) => join(root, data, 'app.sqlite');
  const old = openDatabase(sqlite('a'));
  migrateSqlite(old.database.$client, readMigrations(defaultMigrationsFolder).slice(0, 21));
  old.close();
  const live = new Set<() => Promise<void>>();
  function open(data: string, prior?: DomainCodex) {
    const db = openDatabase(sqlite(data));
    migrateDatabase(db.database);
    const codex = new DomainCodex();
    codex.epoch = operationId();
    if (prior)
      for (const [id, thread] of prior.threads) codex.threads.set(id, structuredClone(thread));
    const service = new GatewayService({
      codex,
      codexHome,
      projects: new ProjectRegistry([{ id: 'project', name: 'fixture', path: project }]),
      store: new OperationStore(db.database),
      workspacesRoot: join(root, data, 'workspaces'),
    });
    const close = async () => {
      await service.shutdown();
      db.close();
      live.delete(close);
    };
    live.add(close);
    return { service, codex, close, store: service.instructions };
  }
  try {
    const a = open('a'),
      b = open('b');
    const user = { kind: 'user' } as const;
    for (const ctx of [a, b]) {
      for (const projectId of ['project', null]) {
        const created = await ctx.service.createThread(projectId, {
          clientOperationId: operationId(),
        });
        const { threadId } = created.result as { threadId: string };
        ctx.codex.threads.get(threadId)!.title = 'same title';
      }
      expect((await ctx.service.readGlobalInstructions()).content).toBe('global');
    }
    const instance = { scope: 'instance' } as const;
    const personal = { scope: 'session', threadId: 'thread-2' } as const;
    const input = { content: 'A only', enabled: true, expectedVersion: 0 };
    a.store.save(instance, input);
    a.store.save(personal, { ...input, content: 'personal A' });
    b.store.save(instance, { ...input, content: 'B only' });
    await a.service.teams.execute(user, {
      type: 'setEnabled',
      enabled: true,
      expectedVersion: 0,
      requestKey: operationId(),
    });
    const { teamId } = await a.service.teams.execute(user, {
      type: 'createTeam',
      name: 'Team A',
      leaderThreadId: 'thread-1',
      memberThreadIds: ['thread-2'],
      memberRoles: [{ threadId: 'thread-2', role: 'tester', responsibility: 'check A' }],
      requestKey: operationId(),
    });
    const team = { scope: 'team' as const, teamId: teamId! };
    a.store.save(team, { ...input, content: 'rule A' });
    const before = a.store.effective('thread-2');
    expect(before.layers.map((l) => l.content)).toEqual([
      'A only',
      'rule A',
      'check A',
      'personal A',
    ]);
    expect(a.store.effective('thread-1').layers.map((l) => l.content)).toEqual([
      'A only',
      'rule A',
      '',
    ]);
    await a.close();
    const cold = open('a', a.codex);
    for (const threadId of ['thread-1', 'thread-2']) {
      const resumed = await cold.service.resumeThread(threadId, {
        clientOperationId: operationId(),
      });
      expect(resumed.status).toBe('acknowledged');
    }
    expect(cold.codex.resumes).toBe(2);
    expect(cold.store.effective('thread-2')).toEqual(before);
    expect(cold.store.read(team)).toMatchObject({ version: 1, enabled: true, content: 'rule A' });
    cold.store.save(instance, { content: '', enabled: true, expectedVersion: 1 });
    cold.store.save(personal, { content: 'personal A', enabled: false, expectedVersion: 1 });
    cold.store.save(team, { content: '', enabled: true, expectedVersion: 1 });
    await cold.close();
    const restored = open('a', cold.codex);
    const latest = restored.store.effective('thread-2');
    expect(latest.revision).not.toBe(before.revision);
    expect(latest.layers).toMatchObject([
      { scope: 'instance', content: '', version: 2 },
      { scope: 'team', teamId, isDefault: true, version: 2 },
      { scope: 'role', content: 'check A' },
      { scope: 'session', enabled: false, version: 2, content: '' },
    ]);
    expect(b.store.effective('thread-2').layers.map((l) => l.content)).toEqual(['B only', '']);
    expect(readdirSync(codexHome)).toEqual(['AGENTS.md']);
    expect((await restored.service.readGlobalInstructions()).content).toBe('global');
    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toBe('project');
    expect(a.codex.starts + b.codex.starts + cold.codex.starts + restored.codex.starts).toBe(0);
  } finally {
    for (const close of live) await close();
    rmSync(root, { recursive: true, force: true });
  }
});
