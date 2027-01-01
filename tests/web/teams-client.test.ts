import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamsClient } from '../../src/web/teams/client';

const off = { enabled: false, version: 0, unreadCount: 0, waitingCount: 0 };
const on = { ...off, enabled: true, version: 1, unreadCount: 1, waitingCount: 1 };
const reply = (body: object) => Response.json(body);
let client: TeamsClient;
const send = vi.fn<typeof fetch>();
beforeEach(() => {
  client = new TeamsClient();
  vi.useFakeTimers();
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('fetch', send.mockReset());
});
afterEach(() => {
  client.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('does not poll when disabled or hidden, and only opens a board on demand', async () => {
  send
    .mockResolvedValueOnce(reply(off))
    .mockResolvedValueOnce(reply(on))
    .mockResolvedValueOnce(reply(on))
    .mockResolvedValueOnce(
      reply({ ...on, teams: [], counts: { deferred: 0 }, roots: { items: [], total: 0 } }),
    )
    .mockResolvedValueOnce(reply(on));
  client.resume();
  await vi.advanceTimersByTimeAsync(10000);
  client.visit(true);
  expect(send).toHaveBeenCalledTimes(1);
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  expect(client.getState().status).toEqual(on);
  expect(client.getState().snapshot).toBeUndefined();
  client.visit(true);
  await vi.advanceTimersByTimeAsync(4000);
  expect(client.getState().snapshot?.teams).toEqual([]);
  vi.stubGlobal('document', { visibilityState: 'hidden' });
  client.resume();
  await vi.advanceTimersByTimeAsync(15000);
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    '/api/teams/status',
    '/api/teams/status',
    '/api/teams/status',
    expect.stringMatching(/^\/api\/teams\/overview\?today=/),
    '/api/teams/status',
  ]);
  expect(
    send.mock.calls.every(([, init]) => init?.cache === 'no-store' && init.redirect === 'error'),
  ).toBe(true);
});

it('discards a late board and rejects edits once another device disables Teams', async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((accept) => {
    resolve = accept;
  });
  send
    .mockResolvedValueOnce(reply(on))
    .mockResolvedValueOnce(reply(on))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(reply({ ...off, version: 2 }));
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  client.visit(true);
  await vi.advanceTimersByTimeAsync(0);
  await client.refresh();
  resolve(reply({ ...on, teams: [], counts: { deferred: 0 }, roots: { items: [], total: 0 } }));
  await vi.advanceTimersByTimeAsync(12000);
  expect(client.getState().open).toBeFalsy();
  expect(client.getState().snapshot).toBeUndefined();
  await expect(
    client.command({
      type: 'createTeam',
      name: 'Team',
      leaderThreadId: 'A',
      memberThreadIds: [],
      requestKey: 'key',
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(send).toHaveBeenCalledTimes(4);
});

it('uses the instance version and reconciles an unknown toggle with a read only', async () => {
  send
    .mockResolvedValueOnce(reply(off))
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(reply(on));
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  await client.toggle(true);
  expect(send).toHaveBeenCalledTimes(3);
  expect(JSON.parse(String(send.mock.calls[1]?.[1]?.body))).toEqual({
    type: 'setEnabled',
    enabled: true,
    expectedVersion: 0,
    requestKey: expect.any(String),
  });
  expect(client.getState().status).toEqual(on);
  expect(client.getState().saveFailed).toBe(true);
});

it('drops a late leader view on navigation and cannot write from a closed inbox', async () => {
  const status = { ...on, inbox: { threadId: 'leader', waitingCount: 1, unreadCount: 0 } };
  let resolve!: (response: Response) => void;
  const late = new Promise<Response>((r) => {
    resolve = r;
  });
  send
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(status))
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce(reply(on));
  client.select('leader');
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  client.visit(true, 'other');
  expect(client.getState().open).toBeFalsy();
  client.visit(true, 'leader');
  await vi.advanceTimersByTimeAsync(0);
  expect(send.mock.calls[2]?.[0]).toBe('/api/teams/page');
  expect(JSON.parse(String(send.mock.calls[2]?.[1]?.body))).toMatchObject({
    kind: 'brief',
    leaderThreadId: 'leader',
  });
  client.select('member');
  resolve(reply({ ...on, teams: [{ id: 'team', leaderThreadId: 'leader' }] }));
  await vi.advanceTimersByTimeAsync(0);
  expect(client.getState().snapshot).toBeUndefined();
  expect(client.getState().inbox).toBeUndefined();
  await expect(
    client.command({
      type: 'decideTask',
      teamId: 'team',
      taskId: 't',
      answer: 'Ship',
      requestKey: 'test',
      expectedVersion: 2,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(send).toHaveBeenCalledTimes(4);
});

it('replaces the first status read when startup restores a thread before the server replies', async () => {
  let resolve!: (response: Response) => void;
  const late = new Promise<Response>((r) => {
    resolve = r;
  });
  const inbox = { threadId: 'lead', waitingCount: 1, unreadCount: 1 };
  send.mockReturnValueOnce(late).mockResolvedValueOnce(reply({ ...on, inbox }));
  client.resume();
  client.select('lead');
  await vi.advanceTimersByTimeAsync(0);
  expect(send.mock.calls.map((args) => args[0])).toEqual([
    '/api/teams/status',
    '/api/teams/status?leaderThreadId=lead',
  ]);
  resolve(reply(off));
  await vi.advanceTimersByTimeAsync(0);
  expect(client.getState().status?.inbox).toEqual(inbox);
});

const overview = (teamId: string, version = 1) => ({
  ...on,
  version,
  teamId,
  teams: [{ id: 'red' }, { id: 'blue' }],
  counts: { deferred: 0 },
  roots: { items: [], total: 0 },
});
async function visitBoard() {
  send
    .mockResolvedValueOnce(reply(on))
    .mockResolvedValueOnce(reply(on))
    .mockResolvedValueOnce(reply(overview('red')));
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  client.visit(true);
  await vi.advanceTimersByTimeAsync(0);
  return client.getState().reader!;
}

it.each(['switch', 'disable', 'revoke'])(
  'drops in-flight data on %s even if the transport ignores cancellation',
  async (action) => {
    const reader = await visitBoard();
    let resolve!: (response: Response) => void;
    send.mockReturnValueOnce(
      new Promise<Response>((accept) => {
        resolve = accept;
      }),
    );
    const detail = reader.resource('detail', { taskId: 'old' });
    const load = detail.load();
    if (action === 'switch') {
      send.mockResolvedValueOnce(reply(on)).mockResolvedValueOnce(reply(overview('blue')));
      client.choose('blue');
      await vi.advanceTimersByTimeAsync(0);
    } else {
      send.mockResolvedValueOnce(
        action === 'disable' ? reply(off) : Response.json({}, { status: 403 }),
      );
      await client.refresh();
    }
    resolve(reply({ version: 1, task: { title: 'sensitive' } }));
    await load;
    expect(detail.get().data).toBeUndefined();
    expect(client.getState().overview?.teamId).toBe(action === 'switch' ? 'blue' : undefined);
    expect(client.getState().reader).not.toBe(reader);
    expect(send.mock.calls.some(([url]) => url === '/api/teams')).toBe(false);
  },
);

it('starts from a new version after a conflicting page, without replaying its cursor', async () => {
  const reader = await visitBoard();
  send
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 'TEAM_VERSION_CONFLICT', message: 'refresh' } },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(reply({ ...on, version: 2 }))
    .mockResolvedValueOnce(reply(overview('red', 2)));
  await reader.resource('flat', { filter: 'checks' }).load();
  await vi.advanceTimersByTimeAsync(0);
  expect(client.getState().overview?.version).toBe(2);
  expect(client.getState().refreshed).toBe(true);
  expect(client.getState().reader).not.toBe(reader);
  expect(send.mock.calls.filter(([url]) => url === '/api/teams/page')).toHaveLength(1);
});

it('keeps a paged question and its unique dispatch label across overlapping briefing checks', async () => {
  const status = { ...on, inbox: { threadId: 'leader', waitingCount: 1, unreadCount: 0 } };
  const task = { id: 'task', title: 'Release' };
  const dispatch = { turnId: 'that-turn', status: 'delivered' };
  const waiting = { kind: 'user', audience: 'user', reason: 'Go?' };
  const team = { id: 'team', leaderThreadId: 'leader', results: [] };
  const first = {
    version: 1,
    nextCursor: 'c',
    teams: [{ ...team, tasks: [{ ...task, dispatch }] }],
  };
  let finish!: (r: Response) => void;
  send
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(first))
    .mockResolvedValueOnce(reply(status))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(
      reply({ version: 1, teams: [{ ...team, tasks: [{ ...task, waiting }] }] }),
    );
  client.select('leader');
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  client.visit(true, 'leader');
  await vi.advanceTimersByTimeAsync(0);
  const check = client.refresh();
  await vi.advanceTimersByTimeAsync(0);
  await client.moreBrief();
  finish(reply(first));
  await check;
  expect(client.getState().snapshot?.teams[0]?.tasks).toEqual([{ ...task, dispatch, waiting }]);
  expect(client.getState().nextCursor).toBeUndefined();
  expect(client.getState().loadingMore).toBe(false);
});

it('discovers and clears live requests on unchanged versions, even if an older second page arrives later', async () => {
  const status = { ...on, inbox: { threadId: 'leader', waitingCount: 0, unreadCount: 0 } };
  const first = {
    version: 1,
    nextCursor: 'c',
    teams: [{ id: 'team', leaderThreadId: 'leader', tasks: [], results: [] }],
  };
  const live = {
    ...first,
    requests: [{ version: 'current' }],
    approvals: [{ actionId: 'pending' }],
  };
  let finish!: (value: Response) => void;
  send
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(first))
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(live))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply(first));
  client.select('leader');
  client.resume();
  await vi.advanceTimersByTimeAsync(0);
  client.visit(true, 'leader');
  await vi.advanceTimersByTimeAsync(0);
  expect(client.getState().snapshot?.requests).toBeUndefined();
  await vi.advanceTimersByTimeAsync(4000);
  expect(client.getState().snapshot?.requests).toEqual(live.requests);
  const append = client.moreBrief();
  await vi.advanceTimersByTimeAsync(4000);
  finish(reply(live));
  await append;
  expect(client.getState().snapshot?.requests).toBeUndefined();
  expect(client.getState().snapshot?.approvals).toBeUndefined();
});
