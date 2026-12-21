import { openDatabase } from '../../src/server/db/index.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { execFileSync } from 'node:child_process';
import { backupRestoreCommand } from '../../src/shared/backup-command.js';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { BackupStore } from '../../src/backups/store.js';
import { BackupManager } from '../../src/backups/manager.js';
import { assertNoPendingRestore, restoreBackup, repairRestore } from '../../src/backups/restore.js';
import { migrateSqlite, readMigrations } from '../../src/server/db/history.js';
import { defaultMigrationsFolder } from '../../src/server/db/migrate.js';
import { verifyDatabaseContract } from '../../scripts/verify-database-contract.js';
import { harness, operationId } from './domain-helpers.js';
import { acquireInstanceLock } from '../../src/server/instance-lock.js';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action();
});
async function setup(version = 5, filename = 'config.json') {
  const root = await mkdtemp(join(tmpdir(), 'covro-restore-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const dataDir = join(root, 'data');
  await mkdir(dataDir);
  const config = join(root, filename);
  await writeFile(config, '{"dataDir":"./data","port":8787}');
  const sqlite = new Database(join(dataDir, 'app.sqlite'));
  const migrations = readMigrations(defaultMigrationsFolder);
  migrateSqlite(sqlite, migrations.slice(0, version));
  sqlite.prepare('INSERT INTO preferences VALUES (?, ?)').run('theme', '"dark"');
  sqlite.close();
  const store = new BackupStore({
    directory: join(root, 'backups'),
    dataDir,
    config,
    Sqlite: Database,
    sqliteModulePath: createRequire(import.meta.url).resolve('better-sqlite3'),
    migrations,
    contract: verifyDatabaseContract(),
    appVersion: '0.2.0',
  });
  return { root, dataDir, config, store };
}
it('waits for tasks without interruption, deduplicates submissions, and lets users cancel waiting backups', async () => {
  const { store } = await setup();
  const h = harness();
  cleanup.push(h.close);
  const created = await h.service.createThread('project', { clientOperationId: operationId() });
  const threadId = (created.result as { threadId: string }).threadId;
  await h.service.startTurn(threadId, { clientOperationId: operationId(), text: 'work' });
  const manager = new BackupManager(store, h.service, { pollMs: 5 });
  cleanup.push(() => manager.close());
  const id = randomUUID();
  expect((await manager.start({ clientOperationId: id })).active?.phase).toBe('waiting');
  expect((await manager.start({ clientOperationId: id })).records).toHaveLength(1);
  await expect(manager.start({ clientOperationId: randomUUID() })).rejects.toMatchObject({
    code: 'BACKUP_BUSY',
  });
  const cancelled = await manager.cancel(id);
  expect(cancelled.records[0]?.phase).toBe('cancelled');
  expect(h.service.isInMaintenance()).toBe(false);
  expect(h.codex.starts).toBe(1);
});
it('runs authenticated manual creation/verification routes, rejects traversal and foreign origins, and restores admission', async () => {
  const { store, config } = await setup();
  const h = harness();
  cleanup.push(h.close);
  const manager = new BackupManager(store, h.service, { pollMs: 5 });
  cleanup.push(() => manager.close());
  const app = createApp({
    config: parseConfig({ dataDir: './data' }, config),
    service: h.service,
    staticDir: '/unused',
    backups: manager,
  });
  const id = randomUUID();
  const post = (path: string, value: unknown, origin = 'http://127.0.0.1:8787') =>
    app.request(`http://127.0.0.1:8787${path}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(value),
    });
  expect(
    (await post('/api/backups', { clientOperationId: id }, 'https://foreign.example')).status,
  ).toBe(403);
  expect((await post('/api/backups', { clientOperationId: '../escape' })).status).toBe(400);
  expect((await post('/api/backups', { clientOperationId: id })).status).toBe(202);
  await expect
    .poll(async () => (await manager.status()).records.find((record) => record.id === id)?.phase)
    .toBe('succeeded');
  expect((await post(`/api/backups/${id}/verify`, {})).status).toBe(200);
  expect(h.service.isInMaintenance()).toBe(false);
  await manager.start({ clientOperationId: id });
  expect((await manager.status()).records).toHaveLength(1);
});
it('previews destructive restoration, requires an exact confirmation, refuses a live instance and migrates older backups on a copy', async () => {
  const { store, dataDir, config } = await setup(4);
  await store.create({ id: 'schema-four', trigger: 'manual' });
  const changed = new Database(join(dataDir, 'app.sqlite'));
  changed.prepare('UPDATE preferences SET value=?').run('"light"');
  changed.close();
  await writeFile(config, '{"dataDir":"./data","port":9999}');
  expect(await restoreBackup(store, 'schema-four')).toMatchObject({
    restored: false,
    backupSchema: 4,
    targetSchema: verifyDatabaseContract().schemaVersion,
  });
  await expect(restoreBackup(store, 'schema-four', 'different')).rejects.toMatchObject({
    code: 'RESTORE_CONFIRMATION',
  });
  const release = await acquireInstanceLock(dataDir);
  try {
    await expect(restoreBackup(store, 'schema-four', 'schema-four')).rejects.toMatchObject({
      code: 'INSTANCE_LOCKED',
    });
  } finally {
    await release();
  }
  expect(await restoreBackup(store, 'schema-four', 'schema-four')).toMatchObject({
    restored: true,
  });
  const restored = new Database(join(dataDir, 'app.sqlite'));
  try {
    expect(restored.pragma('user_version', { simple: true })).toBe(
      verifyDatabaseContract().schemaVersion,
    );
    expect(restored.prepare('SELECT value FROM preferences').get()).toEqual({ value: '"dark"' });
  } finally {
    restored.close();
  }
  expect(JSON.parse(await readFile(config, 'utf8')).port).toBe(8787);
  expect((await store.verify('schema-four')).schemaVersion).toBe(4);
});
it('can restore over damaged current data while preserving the damaged originals for inspection', async () => {
  const { store, dataDir, config } = await setup();
  await store.create({ id: 'healthy', trigger: 'manual' });
  await writeFile(join(dataDir, 'app.sqlite'), 'corrupted database');
  await writeFile(config, 'invalid configuration');
  const result = await restoreBackup(store, 'healthy', 'healthy');
  expect(result.restored).toBe(true);
  if (!result.restored) throw new Error('Expected restoration');
  expect(await readFile(join(result.recoveryCopy!, 'original/app.sqlite'), 'utf8')).toBe(
    'corrupted database',
  );
  const restored = new Database(join(dataDir, 'app.sqlite'));
  expect(restored.pragma('integrity_check', { simple: true })).toBe('ok');
  restored.close();
});
it('blocks startup after interrupted replacement and repairs the exact original file collection', async () => {
  const { store, dataDir, config } = await setup();
  const id = randomUUID();
  const stage = join(dataDir, `.covro-restore-${id}`, 'original');
  await mkdir(stage, { recursive: true });
  const originals = [];
  for (const name of ['app.sqlite', 'config.json']) {
    const source = name === 'config.json' ? config : join(dataDir, name);
    await copyFile(source, join(stage, name));
    originals.push({
      name,
      sha256: createHash('sha256')
        .update(await readFile(source))
        .digest('hex'),
    });
  }
  await mkdir(store.options.directory, { recursive: true });
  await writeFile(
    join(store.options.directory, 'restore.json'),
    JSON.stringify({ id, backupId: 'backup', phase: 'replacing', originals }),
  );
  await writeFile(config, '{"dataDir":"./data","port":9999}');
  await assertNoPendingRestore(store.options.directory).then(
    () => {
      throw new Error('must refuse');
    },
    (error) => expect(error.code).toBe('RESTORE_PENDING'),
  );
  expect(await repairRestore(store)).toMatchObject({ repaired: true });
  expect(JSON.parse(await readFile(config, 'utf8')).port).toBe(8787);
  await expect(assertNoPendingRestore(store.options.directory)).resolves.toBeUndefined();
});

it('fails closed when the durable restore journal is malformed', async () => {
  const { store } = await setup();
  await mkdir(store.options.directory, { recursive: true });
  await writeFile(join(store.options.directory, 'restore.json'), 'null');
  await expect(assertNoPendingRestore(store.options.directory)).rejects.toThrow();
});

it.skipIf(process.platform === 'win32')(
  'quotes the same literal host path in the preview and confirmation commands',
  async () => {
    const { store, config } = await setup(5, "Studio's $TEAM.json");
    const id = 'path-test';
    await store.create({ id, trigger: 'manual' });
    const preview = await restoreBackup(store, id);
    if (preview.restored) throw new Error('Expected preview only');
    // Capture argv without running the CLI or applying the restoration.
    const args = (command: string) =>
      execFileSync('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`], {
        env: { TEAM: 'other' },
        encoding: 'utf8',
      })
        .split('\0')
        .slice(0, -1);
    const prefix = ['covro', 'backup', 'restore', id];
    expect(args(backupRestoreCommand(id, config, 'preview'))).toEqual([
      ...prefix,
      '--config',
      config,
    ]);
    expect(args(preview.confirmation)).toEqual([...prefix, '--confirm', id, '--config', config]);
  },
);

it('restores Teams with its switch, receipts, history and read position but no external files', async () => {
  const { root, store, dataDir } = await setup(15);
  const filename = join(dataDir, 'app.sqlite');
  const filePath = join(root, 'plan.txt');
  await writeFile(filePath, 'External contents');
  await store.create({ id: 'previous', trigger: 'manual' });
  expect(await restoreBackup(store, 'previous', 'previous')).toMatchObject({
    restored: true,
    backupSchema: 15,
    targetSchema: verifyDatabaseContract().schemaVersion,
  });

  const user = { kind: 'user' } as const;
  const agent = { kind: 'agent', threadId: 'release' } as const;
  const members = [{ threadId: 'release', title: 'Release', projectId: null, available: true }];
  const db = openDatabase(filename);
  const teams = new TeamsStore(db.database);
  const prepare = async () => {
    expect(teams.status()).toEqual({ enabled: false, version: 0, unreadCount: 0, waitingCount: 0 });
    teams.execute(user, {
      type: 'setEnabled',
      requestKey: 'on',
      expectedVersion: 0,
      enabled: true,
    });
    const teamId = teams.execute(
      user,
      {
        type: 'createTeam',
        requestKey: 'new',
        name: 'Release',
        leaderThreadId: 'release',
        memberThreadIds: [],
        memberRoles: [{ threadId: 'release', role: 'Editor' }],
      },
      members,
    ).teamId!;
    const taskId = teams.execute(
      agent,
      {
        type: 'createTask',
        teamId,
        requestKey: 'plan',
        title: 'Plan',
        deliverable: 'Release notes',
        assigneeThreadId: 'release',
      },
      members,
    ).taskId!;
    const publish = {
      type: 'publishResult',
      audience: 'user',
      teamId,
      taskId,
      requestKey: 'first',
      title: 'Report',
      summary: 'Ready',
      expectedTaskVersion: 1,
      filePath,
    } as const;
    const receipt = teams.execute(agent, publish, members);
    const resultId = receipt.resultId!;
    teams.execute(user, { type: 'markRead', teamId, resultId, version: 1, requestKey: 'opened' });
    teams.execute(
      agent,
      { ...publish, resultId, expectedVersion: 1, requestKey: 'second', summary: 'Update' },
      members,
    );
    teams.execute(
      agent,
      {
        type: 'updateTask',
        teamId,
        taskId,
        expectedVersion: 1,
        requestKey: 'ask',
        status: 'blocked',
        waiting: { kind: 'user', reason: 'Include mobile?', options: ['Yes', 'No'] },
      },
      members,
    );
    teams.execute(user, {
      type: 'decideTask',
      teamId,
      taskId,
      expectedVersion: 2,
      requestKey: 'decide',
      answer: 'Yes',
    });
    const dispatch = {
      type: 'dispatchTask',
      teamId,
      taskId,
      expectedVersion: 3,
      requestKey: 'dispatch',
    } as const;
    const reservation = teams.reserveDispatch(user, dispatch, members);
    teams.execute(
      agent,
      {
        type: 'createTask',
        requestKey: 'subtask',
        title: 'Review',
        teamId,
        parentTaskId: taskId,
        assigneeThreadId: 'release',
        deferredUntil: '2028-02-22',
        evidence: [{ milestone: 'merged', url: 'https://example.org/review' }],
      },
      members,
    );
    const draft = teams.execute(
      agent,
      {
        ...publish,
        requestKey: 'private',
        expectedTaskVersion: reservation.version,
        audience: 'leader',
      },
      members,
    );
    const item = teams
      .read(agent)
      .teams[0]!.tasks[0]!.inbox!.find((i) => i.resultId === draft.resultId)!;
    const take = {
      type: 'handleInbox',
      teamId,
      taskId,
      itemId: item.id,
      expectedVersion: item.version,
      expectedTaskVersion: reservation.version,
      expectedTeamVersion: 1,
      requestKey: 'take',
      resolution: { action: 'claim' },
    } as const;
    teams.execute(agent, take, members);
    const view = teams.read(user);
    const manifest = await store.create({ id: 'teams', trigger: 'manual' });
    expect(manifest.files.map((file) => file.name).sort()).toEqual(['app.sqlite', 'config.json']);
    teams.execute(user, {
      type: 'setEnabled',
      requestKey: 'off',
      enabled: false,
      expectedVersion: view.version,
    });
    return { view, publish, receipt, dispatch, reservation, take };
  };
  const { view, publish, receipt, dispatch, reservation, take } = await prepare().finally(db.close);
  await rm(filePath);
  await restoreBackup(store, 'teams', 'teams');
  const copy = openDatabase(filename);
  try {
    const restored = new TeamsStore(copy.database);
    expect(restored.read(user)).toEqual(view);
    expect(restored.status()).toMatchObject({ enabled: true, unreadCount: 1 });
    expect(restored.execute(agent, take, members)).toMatchObject({ version: 2, replayed: true });
    expect(restored.read(user).teams[0]?.tasks[0]?.inbox).toMatchObject([
      { state: 'claimed', history: [{ state: 'claimed', actor: agent }] },
    ]);
    expect(
      restored.read(user).teams[0]?.results.find((r) => r.id === receipt.resultId),
    ).toMatchObject({
      version: 2,
      readVersion: 1,
      audience: 'user',
      history: [{ version: 1, filePath, audience: 'user' }],
    });
    expect(restored.reserveDispatch(user, dispatch, members)).toEqual({
      ...reservation,
      replayed: true,
    });
    expect(restored.execute(agent, publish, members)).toEqual({ ...receipt, replayed: true });
    await expect(readFile(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(copy.database.$client.pragma('foreign_key_check')).toEqual([]);
  } finally {
    copy.close();
  }
});
