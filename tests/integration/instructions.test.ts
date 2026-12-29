import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDatabase } from '../../src/server/db/index.js';
import { readMigrations, migrateSqlite } from '../../src/server/db/history.js';
import { defaultMigrationsFolder, migrateDatabase } from '../../src/server/db/migrate.js';
import { teamsState, teams, teamMembers } from '../../src/server/db/schema.js';
import { DEFAULT_TEAM_INSTRUCTIONS, InstructionService } from '../../src/server/instructions.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});
const instance = { scope: 'instance' } as const;
const session = (threadId: string) => ({ scope: 'session' as const, threadId });
const edit = (content: string, expectedVersion = 0, enabled = true) => ({
  content,
  enabled,
  expectedVersion,
});

it('upgrades schema 21, keeps versioned edits and tombstones across restarts, and isolates data directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'instructions-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const { logger, records } = captureLogger();
  const home = join(root, 'AGENTS.md');
  writeFileSync(home, 'native CLI');
  const filename = join(root, 'first', 'app.sqlite');
  const previous = openDatabase(filename);
  migrateSqlite(previous.database.$client, readMigrations(defaultMigrationsFolder).slice(0, 21));
  previous.close();
  function reopen(path = filename) {
    const db = openDatabase(path);
    migrateDatabase(db.database);
    cleanup.push(db.close);
    return {
      db,
      service: new InstructionService(
        db.database,
        { project: () => null, ready: () => true, assertWritable: () => {} },
        logger,
      ),
    };
  }
  const a = reopen();
  const b = reopen(join(root, 'second', 'app.sqlite'));
  const personal = session('same-id');
  for (const target of [instance, personal]) {
    a.service.save(target, edit('private instructions'));
    expect(() => a.service.save(target, edit('stale'))).toThrowError(
      expect.objectContaining({ code: 'INSTRUCTIONS_CONFLICT' }),
    );
    expect(b.service.read(target)).toMatchObject({ version: 0, content: '' });
  }
  a.db.close();
  const restarted = reopen();
  for (const target of [instance, personal]) {
    expect(restarted.service.read(target)).toMatchObject({
      version: 1,
      content: 'private instructions',
      enabled: true,
    });
    restarted.service.save(target, edit('updated instructions', 1, false));
  }
  restarted.db.close();
  const disabled = reopen();
  expect(JSON.stringify(disabled.service.effective('same-id'))).not.toContain(
    'updated instructions',
  );
  for (const target of [instance, personal]) {
    expect(disabled.service.read(target)).toMatchObject({
      version: 2,
      content: 'updated instructions',
      enabled: false,
    });
    disabled.service.save(target, edit('', 2));
  }
  disabled.db.close();
  const upgraded = reopen();
  for (const target of [instance, personal]) {
    expect(upgraded.service.read(target)).toMatchObject({ version: 3, content: '', enabled: true });
    expect(() => upgraded.service.save(target, edit('revive'))).toThrowError(
      expect.objectContaining({ status: 409 }),
    );
  }
  expect(readFileSync(home, 'utf8')).toBe('native CLI');
  expect(records.filter((r) => r.event === 'instructions.saved')).toHaveLength(6);
  expect(records.some((r) => r.errorCode === 'INSTRUCTIONS_CONFLICT')).toBe(true);
  expect(JSON.stringify(records)).not.toMatch(
    /private instructions|updated instructions|stale|revive/,
  );
});

it('resolves project and unassigned sessions by ID before their first turn and scopes roles to live membership', async () => {
  const { service, db, codex, close } = harness(undefined, { withUnassigned: true });
  cleanup.push(close);
  const store = service.instructions;
  async function create(projectId: string | null) {
    const operation = await service.createThread(projectId, { clientOperationId: operationId() });
    const { threadId } = operation.result as { threadId: string };
    codex.threads.get(threadId)!.title = 'Same title';
    return threadId;
  }
  const id = await create('project');
  const leader = await create(null);
  const personal = session(id);
  const a = { scope: 'team', teamId: 'a' } as const;
  store.save(instance, edit('all'));
  store.save(personal, edit('personal'), id);
  expect(() => store.save(personal, edit('other', 1), leader)).toThrowError(
    expect.objectContaining({ status: 403 }),
  );
  expect(() => store.save(instance, edit('other', 1), id)).toThrowError(
    expect.objectContaining({ status: 403 }),
  );
  expect(() => store.effective('missing')).toThrowError(expect.objectContaining({ status: 404 }));
  const database = db.database;
  database.insert(teamsState).values({ id: 1, version: 1, enabled: true }).run();
  for (const teamId of ['b', 'a']) {
    database
      .insert(teams)
      .values({ id: teamId, name: 'same team', leaderThreadId: leader, version: 1 })
      .run();
    database
      .insert(teamMembers)
      .values([
        {
          teamId,
          threadId: id,
          projectId: 'project',
          role: 'dev',
          responsibility: 'duty ' + teamId,
        },
        { teamId, threadId: leader, projectId: null },
      ])
      .run();
  }
  expect(() => store.save(a, edit('change'), id)).toThrowError(
    expect.objectContaining({ code: 'TEAM_FORBIDDEN' }),
  );
  store.save(a, edit('rule a'), leader);
  const before = store.effective(id);
  expect(before.status).toBe('pending');
  expect(before.layers.map((l) => l.content)).toEqual([
    'all',
    'rule a',
    'duty a',
    DEFAULT_TEAM_INSTRUCTIONS,
    'duty b',
    'personal',
  ]);
  expect(before.layers[2]).toMatchObject({ scope: 'role', role: 'dev', version: 1, teamId: 'a' });
  expect(store.effective(leader).layers.map((l) => l.content)).toEqual([
    'all',
    'rule a',
    DEFAULT_TEAM_INSTRUCTIONS,
    '',
  ]);
  store.save(a, edit('', 1), leader);
  expect(store.effective(id).layers[1]).toMatchObject({
    isDefault: true,
    version: 2,
    content: DEFAULT_TEAM_INSTRUCTIONS,
  });
  database.update(teams).set({ version: 2, leaderThreadId: id }).where(eq(teams.id, 'a')).run();
  database
    .update(teamMembers)
    .set({ role: 'owner', responsibility: 'new duty' })
    .where(eq(teamMembers.teamId, 'a'))
    .run();
  expect(() => store.save(a, edit('old leader', 2), leader)).toThrowError(
    expect.objectContaining({ status: 403 }),
  );
  const reassigned = store.effective(id);
  expect(reassigned.revision).not.toBe(before.revision);
  expect(reassigned.layers[2]).toMatchObject({ role: 'owner', version: 2, content: 'new duty' });
  database.delete(teamMembers).where(eq(teamMembers.teamId, 'a')).run();
  expect(store.effective(id).layers.map((l) => l.content)).toEqual([
    'all',
    DEFAULT_TEAM_INSTRUCTIONS,
    'duty b',
    'personal',
  ]);
  database.update(teamsState).set({ enabled: false }).run();
  expect(store.effective(id).layers.map((l) => l.content)).toEqual(['all', 'personal']);
  expect(() => store.read(a)).toThrowError(expect.objectContaining({ code: 'TEAMS_DISABLED' }));
  expect(codex.starts).toBe(0);
});
