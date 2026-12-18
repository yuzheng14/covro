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
    .mockResolvedValueOnce(reply({ ...on, teams: [] }))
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
    '/api/teams',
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
  resolve(reply({ ...on, teams: [] }));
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
