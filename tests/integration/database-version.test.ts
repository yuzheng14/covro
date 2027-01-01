import Database from 'better-sqlite3';
import { openDatabase } from '../../src/server/db/index.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { afterEach, expect, it } from 'vitest';
import {
  readMigrations,
  inspectDatabase,
  migrateSqlite,
  requireRestorable,
} from '../../src/server/db/history.js';
import { defaultMigrationsFolder } from '../../src/server/db/migrate.js';
import { verifyDatabaseContract } from '../../scripts/verify-database-contract.js';
import { releaseDatabaseNotes, requireReleaseTag } from '../../scripts/release-compatibility.js';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});
const open = () => {
  const db = new Database(':memory:');
  databases.push(db);
  return db;
};
const migrations = readMigrations(defaultMigrationsFolder);
it('restores every declared historical schema and stamps its complete migration chain atomically', () => {
  const contract = verifyDatabaseContract();
  for (
    let version = contract.minRestorableSchemaVersion;
    version <= contract.schemaVersion;
    version++
  ) {
    const db = open();
    migrateSqlite(db, migrations.slice(0, version));
    db.prepare(
      "INSERT INTO operations (client_operation_id, kind, target, request_digest, state, created_at, updated_at) VALUES ('kept', 'turn.start', 't', 'digest', 'acknowledged', 1, 1)",
    ).run();
    db.pragma('user_version = 0'); // An installation predating the public version contract.
    expect(inspectDatabase(db, migrations)).toMatchObject({ schemaVersion: version, legacy: true });
    requireRestorable(version, contract);
    migrateSqlite(db, migrations);
    expect(db.pragma('user_version', { simple: true })).toBe(contract.schemaVersion);
    expect(db.prepare('SELECT client_operation_id FROM operations').get()).toEqual({
      client_operation_id: 'kept',
    });
    migrateSqlite(db, migrations);
    expect(inspectDatabase(db, migrations).migrationHashes).toHaveLength(contract.schemaVersion);
  }
});
it('rejects future databases, conflicting ordinals, edited migrations and unidentified data without modifying records', () => {
  const db = open();
  migrateSqlite(db, migrations);
  const before = db.serialize();
  expect(() => migrateSqlite(db, migrations.slice(0, -1))).toThrow('不兼容');
  expect(db.serialize()).toEqual(before);
  db.pragma('user_version = 99');
  expect(() => migrateSqlite(db, migrations)).toThrow('不兼容');
  db.pragma(`user_version = ${migrations.length}`);
  expect(() =>
    inspectDatabase(db, [{ ...migrations[0]!, hash: 'changed' }, ...migrations.slice(1)]),
  ).toThrow('不兼容');
  const unknown = open();
  unknown.exec('CREATE TABLE unknown (value text)');
  expect(() => migrateSqlite(unknown, migrations)).toThrow('不兼容');
});
it('does not advance SQL, history or version if a migration fails', () => {
  const db = open();
  migrateSqlite(db, migrations.slice(0, 1));
  const failing = [
    ...migrations,
    {
      hash: 'broken',
      createdAt: Date.now(),
      sql: ['CREATE TABLE should_rollback (value text)', 'INVALID SQL'],
    },
  ];
  expect(() => migrateSqlite(db, failing)).toThrow();
  expect(inspectDatabase(db, migrations).schemaVersion).toBe(1);
  expect(db.pragma('user_version', { simple: true })).toBe(1);
  expect(
    db.prepare("SELECT name FROM sqlite_master WHERE name='should_rollback'").get(),
  ).toBeUndefined();
});
it('adds tagged database compatibility notes idempotently and refuses unknown declarations', () => {
  const contract = verifyDatabaseContract();
  const notes = releaseDatabaseNotes('## Changes\nExisting notes', contract);
  expect(notes).toContain(`DB Schema: **${contract.schemaVersion}**`);
  expect(releaseDatabaseNotes(notes, contract)).toBe(notes);
  expect(() => releaseDatabaseNotes(notes, undefined)).toThrow();
  expect(() => requireRestorable(contract.schemaVersion + 1, contract)).toThrow('不兼容');
});

it('reads Beta compatibility from its source tag without confusing its unstamped source package version', () => {
  expect(() => requireReleaseTag('v0.3.0-beta.1', '0.2.0')).not.toThrow();
  expect(() => requireReleaseTag('v0.3.0', '0.2.0')).toThrow('does not match');
  expect(() => requireReleaseTag('v0.3.0-dev.1', '0.2.0')).toThrow('Invalid');
});

it('keeps saved fixed schedules and their run identity during the adaptive-loop migration', () => {
  const db = open();
  db.pragma('foreign_keys = ON');
  const beforeAdaptive = migrations.slice(0, 13);
  migrateSqlite(db, beforeAdaptive);
  const operation = db.prepare(
    "INSERT INTO operations (client_operation_id, kind, target, request_digest, state, created_at, updated_at) VALUES (?, ?, 'session', 'digest', 'acknowledged', 1, 1)",
  );
  operation.run('loop', 'loop.create');
  operation.run('run', 'turn.start');
  db.prepare(
    "INSERT INTO session_loops (id, thread_id, workspace_key, settings, prompt, interval_ms, status, runs, next_run_at, last_result, last_turn_id, last_operation_id) VALUES ('loop', 'session', 'workspace', '{}', 'Check CI', 300000, 'active', 3, 123, 'completed', 'turn', 'run')",
  ).run();

  migrateSqlite(db, migrations);
  expect(db.prepare('SELECT * FROM session_loops WHERE id = ?').get('loop')).toMatchObject({
    mode: 'fixed',
    interval_ms: 300_000,
    next_run_at: 123,
    status: 'active',
    runs: 3,
    last_result: 'completed',
    last_turn_id: 'turn',
    last_operation_id: 'run',
    last_decision: null,
  });
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

it('adds empty Teams storage to schema 15 without changing conversation or approval data', () => {
  const db = open();
  db.pragma('foreign_keys = ON');
  migrateSqlite(db, migrations.slice(0, 15));
  db.prepare(
    "INSERT INTO thread_links VALUES ('existing', NULL, '/fixture', 'test', NULL, 1)",
  ).run();
  db.prepare("INSERT INTO question_action_history VALUES ('pending', 'existing', '{}')").run();
  migrateSqlite(db, migrations);
  for (const table of [
    'teams_state',
    'teams',
    'team_members',
    'team_tasks',
    'team_results',
    'team_result_revisions',
    'team_receipts',
  ])
    expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
  expect(db.prepare('SELECT thread_id FROM thread_links').get()).toEqual({ thread_id: 'existing' });
  expect(db.prepare('SELECT action_id FROM question_action_history').get()).toEqual({
    action_id: 'pending',
  });
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

it('upgrades populated schema 16 without inventing task history or invalidating receipts', () => {
  const db = open();
  db.pragma('foreign_keys = ON');
  migrateSqlite(db, migrations.slice(0, 16));
  db.exec(`
    INSERT INTO teams_state VALUES (1,1,7);
    INSERT INTO teams VALUES ('team','Release','a',1);
    INSERT INTO team_members VALUES ('team','a',NULL);
    INSERT INTO team_tasks VALUES ('task','team',2,'Verify','a','blocked','Next','{"kind":"user","reason":"Ship?"}','{"threadId":"a","projectId":null}');
    INSERT INTO team_results VALUES ('result','task',1,1);
    INSERT INTO team_result_revisions VALUES ('result',1,'{"title":"Result","summary":"OK","source":{"threadId":"a","projectId":null}}');
    INSERT INTO team_receipts VALUES ('identity','hash','{"version":2}');
  `);
  migrateSqlite(db, migrations);
  expect(db.prepare('SELECT * FROM teams_state').get()).toMatchObject({ enabled: 1, version: 7 });
  expect(db.prepare('SELECT auto_review FROM teams').get()).toEqual({ auto_review: 0 });
  expect(db.prepare('SELECT * FROM team_members').get()).toMatchObject({
    thread_id: 'a',
    role: null,
    responsibility: null,
  });
  expect(db.prepare('SELECT * FROM team_tasks').get()).toMatchObject({
    version: 2,
    status: 'blocked',
    waiting: '{"kind":"user","reason":"Ship?"}',
    parent_task_id: null,
    deliverable: null,
    dependencies: null,
    evidence: null,
    decision_pending: 0,
    dispatch: null,
    deferred_until: null,
    final_result: null,
  });
  expect(db.prepare('SELECT * FROM team_task_progress').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM team_decisions').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM team_results').get()).toMatchObject({ read_version: 1 });
  expect(db.prepare('SELECT * FROM team_result_revisions').get()).toMatchObject({ version: 1 });
  expect(db.prepare('SELECT * FROM team_receipts').get()).toEqual({
    operation_id: 'identity',
    digest: 'hash',
    receipt: '{"version":2}',
  });
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

it('keeps schema 16 results unclassified and preserves their read watermark during a manual handoff', () => {
  const db = openDatabase(':memory:');
  try {
    const sqlite = db.database.$client;
    migrateSqlite(sqlite, migrations.slice(0, 16));
    sqlite.exec(`
      INSERT INTO teams_state VALUES (1,1,9);
      INSERT INTO teams VALUES ('team','Release','lead',1);
      INSERT INTO team_members VALUES ('team','lead',NULL);
      INSERT INTO team_tasks VALUES ('t','team',3,'Verify','lead','done','',NULL,'{"threadId":"lead","projectId":null}');
      INSERT INTO team_results VALUES ('r','t',2,1);
      INSERT INTO team_result_revisions VALUES ('r',1,'{"title":"Draft","summary":"V1","source":{"threadId":"lead","projectId":null}}');
      INSERT INTO team_result_revisions VALUES ('r',2,'{"title":"Done","summary":"V2","source":{"threadId":"lead","projectId":null,"turnId":"original"}}');
    `);
    migrateSqlite(sqlite, migrations);
    const teams = new TeamsStore(db.database);
    const user = { kind: 'user' } as const;
    const view = () => teams.read(user).teams[0]!.results[0]!;
    expect(teams.status()).toMatchObject({ version: 9, unreadCount: 0 });
    expect(teams.read(user).unreadCount).toBe(0);
    expect(view()).toMatchObject({
      version: 2,
      summary: 'V2',
      readVersion: 1,
      history: [{ version: 1, summary: 'V1' }],
    });
    expect(view().audience).toBeUndefined();
    expect(() =>
      teams.execute(user, {
        type: 'markRead',
        requestKey: 'read',
        teamId: 'team',
        resultId: 'r',
        version: 2,
      }),
    ).toThrowError(expect.objectContaining({ code: 'TEAM_FORBIDDEN' }));
    teams.execute(user, {
      type: 'setResultAudience',
      teamId: 'team',
      resultId: 'r',
      expectedVersion: 2,
      requestKey: 'forward',
      audience: 'user',
    });
    expect(view()).toMatchObject({
      version: 3,
      summary: 'V2',
      source: { turnId: 'original' },
      readVersion: 1,
      audience: 'user',
    });
    expect(view().history.map((r) => r.audience)).toEqual([undefined, undefined]);
    // Forwarding a legacy result cannot put a completed task back in the inbox.
    expect(teams.status().unreadCount).toBe(0);
    expect(teams.read(user).unreadCount).toBe(0);
  } finally {
    db.close();
  }
});

it('preserves existing completion receipts without creating any manual unread marks', () => {
  const db = open();
  migrateSqlite(db, migrations.slice(0, 17));
  db.prepare("INSERT INTO turn_completion_reads VALUES ('existing', 'turn')").run();
  migrateSqlite(db, migrations);
  expect(db.prepare('SELECT * FROM turn_completion_reads').all()).toEqual([
    { thread_id: 'existing', turn_id: 'turn' },
  ]);
  expect(db.prepare('SELECT * FROM thread_unread_marks').all()).toEqual([]);
});

it('indexes current internal work from schema 18 once without waking a leader or changing a task', () => {
  const db = openDatabase(':memory:');
  try {
    const sql = db.database.$client;
    migrateSqlite(sql, migrations.slice(0, 18));
    sql.exec(`
    INSERT INTO teams_state VALUES (1,1,5);
    INSERT INTO teams VALUES ('t','Release','lead',1,1);
    INSERT INTO team_members(team_id,thread_id) VALUES ('t','lead'),('t','member');
    INSERT INTO team_tasks(id,team_id,version,title,assignee_thread_id,status,next_step,waiting,source)
    VALUES ('task','t',4,'Guide','member','blocked','','{"kind":"user","reason":"A?","options":["A","B"],"source":{"threadId":"member","projectId":null}}','{"threadId":"lead","projectId":null}');
    INSERT INTO team_results VALUES ('draft','task',2,1),('shared','task',1,0);
    INSERT INTO team_result_revisions VALUES
      ('draft',1,'{"title":"Prior","summary":"v1","source":{"threadId":"member","projectId":null}}','user'),
      ('draft',2,'{"title":"Now","summary":"v2","source":{"threadId":"member","projectId":null}}','leader'),
      ('shared',1,'{"title":"Shared","summary":"Done","source":{"threadId":"member","projectId":null}}','user');
  `);
    migrateSqlite(sql, migrations);
    migrateSqlite(sql, migrations);
    const store = new TeamsStore(db.database);
    const view = store.read({ kind: 'user' });
    expect(view).toMatchObject({ unreadCount: 1, waitingCount: 0, version: 5 });
    expect(view.teams[0]?.tasks[0]).toMatchObject({
      version: 4,
      inbox: [
        { kind: 'question', state: 'pending', options: ['A', 'B'], source: { threadId: 'member' } },
        { kind: 'result', text: 'Now', resultVersion: 2, state: 'pending' },
      ],
    });
    expect(sql.prepare('SELECT * FROM background_tasks').all()).toEqual([]);
    expect(sql.pragma('foreign_key_check')).toEqual([]);
  } finally {
    db.close();
  }
});

it('upgrades schema 22 without inferring residency from a role or changing the roster', () => {
  const db = open();
  migrateSqlite(db, migrations.slice(0, 22));
  db.exec(`INSERT INTO teams(id,name,leader_thread_id,version) VALUES ('t','team','w',3);
    INSERT INTO team_members(team_id,thread_id,project_id,role,responsibility)
      VALUES ('t','w','p','Resident','Keep the original text');`);
  migrateSqlite(db, migrations);
  expect(db.prepare('SELECT role,responsibility,resident FROM team_members').get()).toEqual({
    role: 'Resident',
    responsibility: 'Keep the original text',
    resident: 0,
  });
});
