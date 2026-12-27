import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
});
const origin = 'http://127.0.0.1:26420';
const url = origin + '/api/teams';
const base = { teamId: 'A', version: 7 };
async function setup() {
  const { logger, records } = captureLogger();
  const ctx = harness(logger);
  cleanup.push(ctx.close);
  await ctx.service.createThread('project', { clientOperationId: operationId() });
  const db = ctx.db.database.$client;
  db.exec(`
 INSERT INTO teams_state VALUES(1,1,7);
 INSERT INTO teams(id,name,version,leader_thread_id) VALUES('A','Release',1,'thread-1'),('B','Other',1,'thread-1');
 INSERT INTO team_members(team_id,thread_id,project_id) VALUES('A','thread-1','project'),('B','thread-1','project');
 INSERT INTO team_tasks(id,team_id,title,status,version,next_step,source,assignee_thread_id,parent_task_id,waiting) VALUES
 ('root','A','Release','assigned',1,'Plan','{}','thread-1',null,null),
 ('leaf','A','PRIVATE_DONE','done',1,'','{}','thread-1','root',null),
 ('blocked','A','Needs help','blocked',1,'','{}','thread-1','root','{"kind":"other","target":"A","reason":"PRIVATE_OTHER"}'),
 ('last','A','Question','blocked',1,'PRIVATE_NEXT','{}','thread-1','root','{"kind":"user","audience":"user","reason":"Choose"}'),
 ('closed','A','PRIVATE_CLOSED','done',1,'','{}','thread-1',null,null),
 ('second','A','Other','assigned',1,'Plan','{}','thread-1',null,null),
 ('outside','B','PRIVATE_TEAM','assigned',1,'','{}','thread-1',null,null);
 INSERT INTO team_results VALUES('result','last',4,0);
 INSERT INTO team_result_revisions(result_id,version,body,audience) VALUES
 ('result',1,'{"title":"old","summary":"OLD_USER","source":{}}','user'),
 ('result',2,'{"title":"secret","summary":"PRIVATE_REV","source":{}}','leader'),
 ('result',3,'{"title":"new","summary":"NEW_USER","source":{}}','user'),
 ('result',4,'{"title":"Report","summary":"USER_BODY","source":{}}','user');
 INSERT INTO team_inbox(id,task_id,version,body) VALUES('q','last',1,'{"text":"PRIVATE_INBOX","state":"forwarded","history":[]}');
 INSERT INTO team_decisions VALUES('last',1,'{"audience":"leader","answer":"PRIVATE_ANSWER"}');
 `);
  const config = parseConfig(
    { port: 26420, publicOrigin: [origin], dataDir: ctx.directory },
    join(ctx.directory, 'config.json'),
  );
  const app = createApp({ config, service: ctx.service, staticDir: ctx.directory, logger });
  const request = (input: object) =>
    app.request(url + '/page', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  const page = async (input: object) => {
    const response = await request({ ...base, ...input });
    expect(response.status).toBe(200);
    return response.json();
  };
  const overview = async () => {
    const res = await app.request(url + '/overview?limit=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    return res.json();
  };
  vi.spyOn(TeamsStore.prototype, 'read').mockImplementation(() => {
    throw Error('Unexpected full read');
  });
  return { ...ctx, records, db, app, request, page, overview };
}

it('summarizes unseen descendants and batches siblings with scoped, expiring cursors', async () => {
  const { page, overview, db, request, records } = await setup();
  const top = await overview();
  expect(top).toMatchObject({
    version: 7,
    teamId: 'A',
    waitingCount: 1,
    unreadCount: 1,
    counts: { total: 5, done: 2, questions: 1, closedRoots: 1, issues: 2 },
    roots: {
      total: 2,
      items: [
        {
          task: { id: 'root' },
          childCount: 3,
          counts: { total: 3, done: 1 },
          question: { task: { id: 'last' } },
          blocker: { task: { id: 'blocked' } },
          fresh: { id: 'result' },
        },
      ],
    },
  });
  expect(JSON.stringify(top)).not.toMatch(
    /PRIVATE_DONE|PRIVATE_CLOSED|PRIVATE_TEAM|PRIVATE_INBOX|PRIVATE_REV|USER_BODY|PRIVATE_ANSWER/,
  );
  const parent = { parentTaskId: 'root', filter: 'all', limit: 1 };
  const { pages } = await page({
    kind: 'children',
    branches: [
      parent,
      { ...parent, filter: 'issues' },
      { filter: 'overview', cursor: top.roots.nextCursor },
      { filter: 'closed' },
    ],
  });
  expect(pages).toMatchObject([
    { total: 3, items: [{ task: { id: 'leaf' } }] },
    { total: 2, items: [{ task: { id: 'blocked' } }] },
    { total: 2, items: [{ task: { id: 'second' } }] },
    { total: 1, items: [{ task: { id: 'closed' } }] },
  ]);
  const cursor = pages[0].nextCursor;
  const next = { ...base, kind: 'children', branches: [{ ...parent, cursor, limit: 10 }] };
  expect(await page(next)).toMatchObject({
    pages: [{ items: [{ task: { id: 'blocked' } }, { task: { id: 'last' } }] }],
  });
  expect(
    (await request({ ...next, branches: [{ ...parent, cursor, filter: 'issues' }] })).status,
  ).toBe(409);
  expect(
    (await request({ ...next, teamId: 'B', branches: [{ filter: 'all', cursor }] })).status,
  ).toBe(409);
  expect((await request({ ...base, kind: 'detail', taskId: 'outside' })).status).toBe(404);
  expect((await request({ ...base, kind: 'flat', filter: 'all', limit: 51 })).status).toBe(400);
  expect(await page({ kind: 'path', taskId: 'last' })).toMatchObject({
    nodes: [{ task: { id: 'root' } }, { task: { id: 'last' } }],
  });
  expect(await page({ kind: 'flat', filter: 'questions' })).toMatchObject({
    items: [{ path: [{ id: 'root' }, { id: 'last' }] }],
  });
  expect(await page({ kind: 'detail', taskId: 'last' })).toMatchObject({
    task: { inbox: [{ text: 'PRIVATE_INBOX' }], decisions: [{ answer: 'PRIVATE_ANSWER' }] },
  });
  db.exec(
    "UPDATE team_tasks SET parent_task_id='second' WHERE id='last'; UPDATE teams_state SET version=8",
  );
  expect((await request(next)).status).toBe(409);
  expect((await request({ ...next, version: 8 })).status).toBe(409);
  expect((await overview()).roots.items[0].task.id).toBe('second');
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('scopes brief entries and version lookups to public heads and public revisions', async () => {
  const { page, request, db } = await setup();
  const leaderThreadId = 'thread-1';
  const brief = { kind: 'brief', limit: 1, leaderThreadId };
  const a = await (await request(brief)).json();
  expect(a).toMatchObject({
    total: 2,
    teams: [{ tasks: [{ id: 'last', waiting: { reason: 'Choose' } }] }, {}],
  });
  const b = await (await request({ ...brief, cursor: a.nextCursor })).json();
  expect(b.teams[0].results).toMatchObject([{ title: 'Report', summary: '' }]);
  expect(JSON.stringify([a, b])).not.toMatch(/PRIVATE_|USER_BODY|OLD_USER|NEW_USER/);
  const card = { leaderThreadId, resultId: 'result' };
  expect(await page({ kind: 'result', ...card })).toMatchObject({
    historyCount: 2,
    result: { summary: 'USER_BODY', history: [] },
  });
  const history = { kind: 'history', limit: 1, ...card };
  const first = await page(history);
  expect(first).toMatchObject({ total: 2, items: [{ summary: 'NEW_USER' }] });
  expect(await page({ ...history, cursor: first.nextCursor })).toMatchObject({
    items: [{ summary: 'OLD_USER' }],
  });
  const revision = { ...base, kind: 'revision', resultId: 'result', resultVersion: 2 };
  expect((await request({ ...revision, leaderThreadId })).status).toBe(404);
  expect(await page(revision)).toMatchObject({ revision: { summary: 'PRIVATE_REV' } });
  expect(await page({ kind: 'results', taskId: 'last', filter: 'all' })).toMatchObject({
    items: [{ title: 'Report', readVersion: 0 }],
  });
  db.exec(
    "UPDATE team_result_revisions SET audience='leader' WHERE version=4;UPDATE teams_state SET version=8",
  );
  expect((await request({ ...base, ...history, version: 8 })).status).toBe(404);
});

it('rejects a late directory response after disable, without returning bodies', async () => {
  const { request, db, codex } = await setup();
  const gate = deferred<void>();
  const pending = deferred<void>();
  vi.spyOn(codex, 'readThreadMetadata').mockImplementationOnce(async () => {
    pending.resolve();
    await gate.promise;
    return codex.threads.get('thread-1')!;
  });
  const response = request({ ...base, kind: 'detail', taskId: 'last' });
  await pending.promise;
  db.exec('UPDATE teams_state SET enabled=0, version=8');
  gate.resolve();
  const res = await response;
  expect(res.status).toBe(409);
  expect(await res.text()).not.toContain('PRIVATE_');
  expect((await request({ ...base, kind: 'detail', taskId: 'last' })).status).toBe(403);
});
