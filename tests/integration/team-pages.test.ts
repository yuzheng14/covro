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

it('keeps unassigned plans visible without flagging them or hiding genuine blockers', async () => {
  const { db, page } = await setup();
  db.exec(`
    INSERT INTO team_tasks(id,team_id,title,status,version,next_step,source,parent_task_id) VALUES
    ('plan','A','Next release','unassigned',1,'Plan','{}',null),
    ('area','A','Workspace','unassigned',1,'','{}','plan'),
    ('item','A','Download','unassigned',1,'','{}','area');
  `);
  const flat = (filter: string, version = base.version) =>
    page({ kind: 'flat', rootTaskId: 'plan', filter, version });
  const planned = await flat('all');
  expect(planned.total).toBe(3);
  expect(planned.items[0]).toMatchObject({
    closed: false,
    counts: { total: 1, unassigned: 1, active: 3, issues: 0, blockers: 0, checks: 0, ready: 0 },
  });
  expect((await flat('unassigned')).items[0].task.id).toBe('item');
  expect((await flat('blockers')).total).toBe(0);
  expect((await flat('checks')).total).toBe(0);
  db.exec(`
    UPDATE team_tasks SET parent_task_id='area' WHERE id='blocked';
    UPDATE teams_state SET version=8;
  `);
  expect(await flat('blockers', 8)).toMatchObject({
    total: 1,
    items: [{ task: { id: 'blocked' }, issue: 'blocked' }],
  });
  expect((await flat('all', 8)).items[0].counts).toMatchObject({ issues: 1, blockers: 1 });
});

it('loads progress only for the requested subtree with scoped cursors and deterministic ties', async () => {
  const { db, page, request, overview, records } = await setup();
  db.exec(`INSERT INTO team_task_progress(task_id,version,recorded_at,note) VALUES
  ('root',1,2,'25% draft'),('leaf',1,2,'50% preview'),('outside',1,3,'PRIVATE_NOTE'),('second',1,4,'unrelated')`);
  const top = await overview();
  expect(top.roots.items[0].hasProgress).toBe(true);
  expect(JSON.stringify(top)).not.toMatch(/25% draft|50% preview|PRIVATE_NOTE|unrelated/);
  const q = { kind: 'progress', rootTaskId: 'root', limit: 1 };
  const first = await page(q);
  expect(first).toMatchObject({
    total: 2,
    items: [{ taskId: 'leaf', note: '50% preview', version: 1, recordedAt: 2 }],
  });
  const next = { ...base, ...q, cursor: first.nextCursor };
  expect(await page(next)).toMatchObject({
    total: 2,
    items: [{ taskId: 'root', note: '25% draft' }],
  });
  expect((await request({ ...next, rootTaskId: 'second' })).status).toBe(409);
  expect((await request({ ...base, ...q, rootTaskId: 'outside' })).status).toBe(404);
  expect(JSON.stringify(records)).not.toMatch(/25% draft|50% preview|PRIVATE_NOTE/);
});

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
          latest: { id: 'result' },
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
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'http.completed',
      route: '/api/teams/page',
      status: 200,
      level: 20,
      requestId: expect.any(String),
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'http.failed',
      route: '/api/teams/page',
      errorCode: 'TEAM_VERSION_CONFLICT',
      status: 409,
    }),
  );
  expect(JSON.stringify(records)).not.toContain(cursor);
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
    items: [{ title: 'Report', readVersion: 0, excerpt: 'USER_BODY' }],
  });
  db.exec(
    "UPDATE team_result_revisions SET audience='leader' WHERE version=4;UPDATE teams_state SET version=8",
  );
  expect((await request({ ...base, ...history, version: 8 })).status).toBe(404);
  const internal = await page({ kind: 'results', taskId: 'last', filter: 'all', version: 8 });
  expect(internal.items[0]).not.toHaveProperty('excerpt');
  expect(JSON.stringify(internal)).not.toContain('USER_BODY');
});

it('limits task result excerpts to 160 code points and omits them from the team list', async () => {
  const { db, page } = await setup();
  const prefix = '测'.repeat(159) + '🧩';
  db.prepare(
    "UPDATE team_result_revisions SET body=json_set(body,'$.summary',?) WHERE version=4",
  ).run(prefix + 'ab');
  const results = { kind: 'results', filter: 'all' };
  expect((await page(results)).items[0]).not.toHaveProperty('excerpt');
  expect(await page({ ...results, taskId: 'last' })).toMatchObject({
    items: [{ excerpt: prefix + '…' }],
  });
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

it('keeps role labels for decisions but no assignments, history drafts or policy in either briefing', async () => {
  const { db, app, request } = await setup();
  vi.restoreAllMocks();
  db.exec(`
 UPDATE team_members SET role='Reviewer',responsibility='PRIVATE_RESPONSIBILITY' WHERE team_id='A';
 UPDATE team_members SET role='PRIVATE_UNRELATED_ROLE' WHERE team_id='B';
 UPDATE team_tasks SET deliverable='PRIVATE_PLAN',evidence='[{"milestone":"merged","url":"https://example.test/PRIVATE_URL"}]' WHERE id='last';
 UPDATE team_tasks SET decision_pending=1,next_step='PRIVATE_STEP' WHERE id='second';
 INSERT INTO team_decisions VALUES('second',1,'{"audience":"user","answer":"PRIVATE_REPLACED"}'),('second',2,'{"audience":"user","answer":"Approved"}');
 `);
  const leaderThreadId = 'thread-1';
  const old = await (await app.request(url + '?leaderThreadId=' + leaderThreadId)).json();
  const current = await (await request({ kind: 'brief', leaderThreadId })).json();
  for (const brief of [old, current]) {
    expect(brief.teams[0].memberRoles).toEqual([{ threadId: 'thread-1', role: 'Reviewer' }]);
    expect(brief.teams[0].tasks).toMatchObject([
      { id: 'last', waiting: { reason: 'Choose' } },
      { id: 'second', decisionPending: true, decisions: [{ version: 2, answer: 'Approved' }] },
    ]);
    expect(JSON.stringify(brief)).not.toMatch(/PRIVATE_|reviewPolicy|responsibility|operationId/);
  }
  expect(old.teams[0].results[0]).toMatchObject({
    summary: 'USER_BODY',
    history: [{ version: 3 }, { version: 1 }],
  });
  expect(JSON.stringify(current)).not.toMatch(/USER_BODY|NEW_USER|OLD_USER/);
});

it('adds only unique delivered public task labels for a live approval turn', async () => {
  const { db, service, codex, request } = await setup();
  await service.createThread('project', { clientOperationId: operationId() });
  db.exec(`
 INSERT INTO team_members(team_id,thread_id,project_id) VALUES('A','thread-2','project');
 UPDATE team_tasks SET assignee_thread_id='thread-2',dispatch='{"status":"delivered","assigneeThreadId":"thread-2","turnId":"turn","operationId":"PRIVATE_ID","accepted":false}' WHERE id IN ('last','leaf');
 `);
  codex.emit({
    type: 'action',
    action: {
      actionId: operationId(),
      codexEpoch: codex.epoch,
      rpcId: 1,
      kind: 'network',
      threadId: 'thread-2',
      turnId: 'turn',
      status: 'pending',
      title: 'PRIVATE_COMMAND',
      options: [],
    },
  });
  const read = async () => (await request({ kind: 'brief', leaderThreadId: 'thread-1' })).json();
  const first = await read();
  expect(first.teams[0].tasks).toMatchObject([
    { id: 'last', dispatch: { status: 'delivered', turnId: 'turn' } },
  ]);
  expect(JSON.stringify(first)).not.toContain('PRIVATE_');
  db.exec(
    `UPDATE team_tasks SET status='blocked',waiting='{"kind":"user","audience":"user","reason":"Question"}' WHERE id='leaf';UPDATE teams_state SET version=8`,
  );
  expect(JSON.stringify(await read())).not.toContain('"dispatch"');
  expect((await read()).requests ?? []).toHaveLength(0);
  codex.threads.get('thread-2')!.archived = true;
  expect((await read()).approvals).toEqual([]);
  expect((await read()).requests ?? []).toHaveLength(0);
});

it('reuses a scalar index only within one team version, directory and due interval', async () => {
  const { db, overview, page, request, codex } = await setup();
  const prepare = vi.spyOn(db, 'prepare');
  const reads = () =>
    prepare.mock.calls.filter(([text]) => String(text).includes('t.parent_task_id parent')).length;
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  db.prepare("UPDATE team_tasks SET deferred_until=? WHERE id='second'").run(
    new Date(now + 1000).toISOString(),
  );
  const first = await overview();
  expect(first.counts.urgent).toBe(0);
  const filter = { ...base, kind: 'flat', filter: 'all', limit: 1, today };
  const flat = await page(filter);
  expect(await page({ ...filter, cursor: flat.nextCursor })).toMatchObject({
    items: [{ task: { id: 'leaf' } }],
  });
  expect(reads()).toBe(1);
  clock.mockReturnValue(now + 1000);
  expect((await request({ ...filter, cursor: flat.nextCursor })).status).toBe(409);
  expect((await page({ ...filter, filter: 'urgent' })).items[0].task.id).toBe('second');
  expect(reads()).toBe(2);
  const after = await page(filter);
  codex.threads.get('thread-1')!.archived = true;
  expect((await request({ ...filter, cursor: after.nextCursor })).status).toBe(409);
  expect((await page({ ...filter, filter: 'ready' })).total).toBe(0);
  expect(reads()).toBe(3);
  expect((await page({ ...filter, teamId: 'B' })).items[0].task.id).toBe('outside');
  expect(reads()).toBe(4);
});

it('retains an unmet milestone but folds an unread finished child and counts checks independently', async () => {
  const { db, overview, page } = await setup();
  db.exec(`
 UPDATE team_tasks SET dependencies='[{"taskId":"root","milestone":"merged"}]' WHERE id='closed';
 UPDATE team_results SET task_id='leaf';
 UPDATE team_tasks SET deferred_until='2031-05-01' WHERE id='second';
 `);
  const top = await overview();
  expect(top.counts).toMatchObject({ closedRoots: 0, openRoots: 3, done: 2, unread: 0 });
  const checks = await page({ kind: 'flat', filter: 'checks', today: '2031-04-30' });
  expect(checks.items[0]).toMatchObject({
    task: { id: 'closed' },
    issue: 'needsReview',
    missingTitle: 'Release',
    review: true,
  });
  expect((await page({ kind: 'flat', filter: 'urgent', today: '2031-05-01' })).total).toBe(2);
  const children = await page({
    kind: 'children',
    branches: [
      { filter: 'closed', parentTaskId: 'root' },
      { filter: 'issues', parentTaskId: 'root' },
    ],
  });
  expect(children.pages[0].items[0]).toMatchObject({
    task: { id: 'leaf' },
    closed: true,
    unread: false,
    missingResult: false,
  });
  expect(children.pages[1].total).toBe(2);
  db.exec(
    `UPDATE team_tasks SET evidence='[{"milestone":"merged","url":"https://example.org/merged"}]' WHERE id='root';UPDATE teams_state SET version=8`,
  );
  const next = await overview();
  expect(next.counts.closedRoots).toBe(1);
  expect(await page({ version: 8, kind: 'detail', taskId: 'closed' })).toMatchObject({
    dependencies: [{ id: 'root', evidence: [{ url: 'https://example.org/merged' }] }],
  });
});

it('bounds first-page content for a wide branch and reads a batch with one task projection', async () => {
  const { db, overview, page } = await setup();
  const insert = db.prepare(
    "INSERT INTO team_tasks (id,team_id,title,status,version,next_step,source,parent_task_id) VALUES(?,'A','PRIVATE_ARCHIVE','done',1,'','{}','root')",
  );
  const populate = db.transaction((start: number, end: number) => {
    for (let i = start; i < end; i++) insert.run('c' + i);
    db.exec('UPDATE teams_state SET version=version+1');
  });
  populate(0, 1000);
  const small = JSON.stringify(await overview());
  populate(1000, 10000);
  db.exec("UPDATE team_tasks SET parent_task_id='c9999' WHERE id IN ('blocked','last')");
  const large = await overview();
  expect(large.roots.items[0]).toMatchObject({
    question: { task: { id: 'last' } },
    blocker: { task: { id: 'blocked' } },
    latest: { id: 'result' },
    counts: { done: 10000 },
  });
  expect(JSON.stringify(large)).not.toMatch(/PRIVATE_ARCHIVE|PRIVATE_INBOX|PRIVATE_REV|USER_BODY/);
  expect(JSON.stringify(large).length).toBeLessThan(small.length + 100);
  const prepare = vi.spyOn(db, 'prepare');
  const result = await page({
    kind: 'children',
    version: 9,
    branches: [
      { filter: 'closed', parentTaskId: 'root', limit: 2 },
      { filter: 'issues', parentTaskId: 'root' },
      { filter: 'all', parentTaskId: 'c9999' },
    ],
  });
  expect(result.pages).toMatchObject([
    { total: 10000 },
    { items: [{ task: { id: 'c9999' } }] },
    { total: 2 },
  ]);
  expect(prepare.mock.calls.filter(([text]) => String(text).includes('"next_step"'))).toHaveLength(
    1,
  );
});

it('never presents a past public reply as pending for a newer internal handoff', async () => {
  const { db, page, overview } = await setup();
  db.exec(`
 UPDATE team_tasks SET decision_pending=1 WHERE id='second';
 INSERT INTO team_decisions VALUES ('second',1,'{"audience":"user","answer":"Older","handlerThreadId":"thread-1"}'),('second',2,'{"audience":"leader","answer":"PRIVATE_INTERNAL"}');
 UPDATE team_tasks SET waiting='{"kind":"user","audience":"user","requestType":"acceptance","reason":"Retest","acceptance":{"steps":"Type","expected":"Visible"}}' WHERE id='last';
 `);
  const expected = {
    task: {
      waiting: { requestType: 'acceptance', acceptance: { steps: 'Type', expected: 'Visible' } },
    },
  };
  expect((await overview()).roots.items[0].question).toMatchObject(expected);
  expect((await page({ kind: 'flat', filter: 'questions' })).items[0]).toMatchObject(expected);
  const history = await page({ kind: 'flat', filter: 'history' });
  expect(history.items[0].task.decisions).toMatchObject([{ answer: 'Older' }]);
  expect(history.items[0].task.decisionPending).toBeUndefined();
  expect(JSON.stringify(history)).not.toContain('PRIVATE_INTERNAL');
});

it('projects the exact public final revision into overview, closed tasks, detail and brief only while visible', async () => {
  const { db, overview, page, request } = await setup();
  db.exec(`
    UPDATE team_results SET task_id='closed' WHERE id='result';
    UPDATE team_tasks SET final_result='{"resultId":"result","version":3}' WHERE id IN ('closed','last');
  `);
  const finalResult = { resultId: 'result', version: 3, title: 'new' };
  const detail = await page({ kind: 'detail', taskId: 'closed' });
  expect(detail.task.finalResult).toEqual(finalResult);
  expect((await page({ kind: 'detail', taskId: 'last' })).task.finalResult).toBeUndefined();

  const open = await overview();
  expect(open.counts).toMatchObject({ closedRoots: 1, unread: 0 });
  const ended = await page({ kind: 'children', branches: [{ filter: 'closed' }] });
  expect(ended.pages[0].items[0].task.finalResult).toEqual(finalResult);
  const brief = async () => (await request({ kind: 'brief', leaderThreadId: 'thread-1' })).json();
  expect((await brief()).teams[0].results[0]).toMatchObject({
    version: 4,
    finalTitle: 'new',
    finalVersion: 3,
  });
  expect((await page({ kind: 'results', filter: 'all' })).items[0]).toMatchObject({
    finalVersion: 3,
    finalTitle: 'new',
  });
  expect(
    (
      await page({
        kind: 'revision',
        resultId: 'result',
        resultVersion: 3,
        leaderThreadId: 'thread-1',
      })
    ).revision.summary,
  ).toBe('NEW_USER');
  expect(JSON.stringify(await brief())).not.toMatch(/NEW_USER|PRIVATE_|USER_BODY/);
  db.exec('UPDATE team_results SET read_version=version; UPDATE teams_state SET version=8');
  const closed = await page({ kind: 'children', branches: [{ filter: 'closed' }], version: 8 });
  expect(closed.pages[0].items[0].task.finalResult).toEqual(finalResult);
  db.exec(
    "UPDATE team_tasks SET final_result=json_set(final_result,'$.version',2); UPDATE teams_state SET version=9",
  );
  expect((await brief()).teams[0].results).toEqual([]);
  expect(
    (await page({ kind: 'detail', taskId: 'closed', version: 9 })).task.finalResult,
  ).toBeUndefined();
  db.exec(
    "UPDATE team_result_revisions SET audience='leader' WHERE version=4; UPDATE teams_state SET version=10",
  );
  expect((await brief()).teams[0].results).toEqual([]);
});

it('selects the last public publication per task even after reading or revising a different card', async () => {
  const { db, overview, page, request, service } = await setup();
  db.exec(`
    INSERT INTO team_results VALUES('half','last',1,0),('private','last',1,0);
    INSERT INTO team_result_revisions(result_id,version,body,audience) VALUES
    ('half',1,'{"title":"50%","summary":"progress","source":{}}','user'),
    ('private',1,'{"title":"PRIVATE","summary":"private","source":{}}','leader');
  `);
  const brief = async () => (await request({ kind: 'brief', leaderThreadId: 'thread-1' })).json();
  expect((await overview()).roots.items[0].latest.title).toBe('50%');
  expect((await brief()).teams[0].results.map((r: { title: string }) => r.title)).toEqual(['50%']);
  expect(service.teams.status().unreadCount).toBe(1);
  expect(
    (await page({ kind: 'results', filter: 'unread' })).items.map((r: { id: string }) => r.id),
  ).toEqual(['half']);
  db.exec(
    "UPDATE team_results SET read_version=1 WHERE id='half'; UPDATE teams_state SET version=8",
  );
  const read = await overview();
  expect(read.unreadCount).toBe(0);
  expect(read.roots.items[0].latest.title).toBe('50%');
  expect(service.teams.status().unreadCount).toBe(0);
  db.exec(`
    INSERT INTO team_result_revisions(result_id,version,body,audience)
      VALUES ('result',5,'{"title":"75%","summary":"updated","source":{}}','user');
    UPDATE team_results SET version=5 WHERE id='result';
    UPDATE teams_state SET version=9;
  `);
  expect((await overview()).roots.items[0].latest.title).toBe('75%');
  expect((await brief()).teams[0].results.map((r: { title: string }) => r.title)).toEqual(['75%']);
  expect(service.teams.status().unreadCount).toBe(1);
  expect((await page({ kind: 'results', filter: 'all', taskId: 'last', version: 9 })).total).toBe(
    3,
  );
});

it('locates current member questions and approvals by original target and verified delivery only', async () => {
  const { db, service, codex, request, records } = await setup();
  for (let i = 0; i < 2; i++)
    await service.createThread('project', { clientOperationId: operationId() });
  db.exec(`
 INSERT INTO team_members(team_id,thread_id,project_id) VALUES ('A','thread-2','project'),('A','thread-3','project');
 UPDATE team_tasks SET assignee_thread_id='thread-2',dispatch='{"status":"delivered","assigneeThreadId":"thread-2","turnId":"turn","operationId":"PRIVATE_ID","accepted":false}' WHERE id='last';`);
  const read = async () => (await request({ kind: 'brief', leaderThreadId: 'thread-1' })).json();
  const native = {
    threadId: 'thread-2',
    turnId: 'turn',
    actionId: operationId(),
    codexEpoch: codex.epoch,
    rpcId: 1,
    kind: 'network' as const,
    title: 'PRIVATE_COMMAND',
    status: 'pending' as const,
    options: [],
  };
  const question = {
    ...native,
    kind: 'questions' as const,
    actionId: operationId(),
    rpcId: 2,
    questions: ['a', 'b'].map((id) => ({
      id,
      header: 'private',
      question: 'PRIVATE_Q',
      isOther: false,
      isSecret: false,
      options: [],
    })),
  };
  const peer = { ...native, threadId: 'thread-3', actionId: operationId(), rpcId: 3 };
  await Promise.all(['thread-2', 'thread-3'].map((id) => codex.renameThread(id, 'Same title')));
  const source = service.projection.get('thread-2')!;
  source.turns.push({
    id: 'turn',
    threadId: 'thread-2',
    status: 'running',
    items: [
      { id: 'item', type: 'agentMessage', questions: [{ title: 'PRIVATE_FORM', options: null }] },
    ],
  });
  for (const action of [native, question, question, peer]) codex.emit({ type: 'action', action });
  const first = await read();
  expect(first.requests).toMatchObject([
    {
      kind: 'approval',
      taskId: 'last',
      taskTitle: 'Question',
      teamId: 'A',
      threadId: 'thread-2',
      projectId: 'project',
      turnId: 'turn',
      target: { kind: 'action', id: native.actionId },
      approval: { rpcId: 1 },
    },
    { kind: 'question', taskId: 'last', target: { kind: 'action', id: question.actionId } },
    { kind: 'question', taskId: 'last', target: { kind: 'question', id: 'item' } },
  ]);
  expect(JSON.stringify(first)).not.toContain('PRIVATE_');
  expect((await read()).requests).toEqual(first.requests);
  db.exec(`UPDATE team_tasks SET assignee_thread_id='thread-3',dispatch='{"status":"delivered","assigneeThreadId":"thread-3","turnId":"turn","accepted":true}' WHERE id='second';
    UPDATE teams_state SET version=8`);
  const mixed = await read();
  expect(mixed.requests).toHaveLength(4);
  expect(mixed.requests).toContainEqual(
    expect.objectContaining({
      taskId: 'second',
      threadId: 'thread-3',
      target: { kind: 'action', id: peer.actionId },
    }),
  );
  codex.threads.get('thread-3')!.archived = true;
  expect((await read()).requests).toEqual(first.requests);
  codex.threads.get('thread-3')!.archived = false;
  db.exec(`UPDATE team_tasks SET dispatch=(SELECT dispatch FROM team_tasks WHERE id='last'), assignee_thread_id='thread-2',status='in_progress' WHERE id='second';
  UPDATE team_tasks SET dispatch=NULL WHERE id='last'; UPDATE teams_state SET version=9`);
  const active = await read();
  expect(active.requests[0]).toMatchObject({ taskId: 'second', taskTitle: 'Other' });
  expect(active.teams[0].tasks.map((task: { id: string }) => task.id)).not.toContain('second');
  codex.emit({ type: 'actionResolved', actionId: native.actionId });
  source.turns[0]!.items[0]!.questions![0]!.title = 'PRIVATE_CHANGED';
  const second = await read();
  expect(second.requests).toHaveLength(2);
  expect(second.requests[1].version).not.toBe(first.requests[2].version);
  db.exec(
    `UPDATE team_tasks SET assignee_thread_id='thread-3' WHERE id='second';UPDATE teams_state SET version=10`,
  );
  expect((await read()).requests ?? []).toHaveLength(0);
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
  expect(codex).toMatchObject({ starts: 0, steers: 0, replies: 0, resumes: 0 });
});
