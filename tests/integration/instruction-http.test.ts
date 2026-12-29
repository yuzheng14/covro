import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { captureLogger } from '../fixtures/logging.js';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import type { Authenticator } from '../../src/server/auth.js';
import { harness, operationId } from './domain-helpers.js';

const origin = 'http://127.0.0.1:8940';
const base = origin + '/api';
const instance = base + '/instructions/instance';
const session = base + '/threads/thread-1/instructions';
const save = { content: 'private text', enabled: true, expectedVersion: 0 };
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
function setup(authenticate?: Authenticator) {
  const { logger, records } = captureLogger();
  const { service, directory, close } = harness(logger, { withUnassigned: true });
  cleanup.push(close);
  const config = parseConfig(
    { port: 8940, publicOrigin: [origin], dataDir: directory },
    join(directory, 'config.json'),
  );
  const app = createApp({ config, service, staticDir: directory, authenticate, logger });
  const post = (url: string, input: unknown, from = origin) =>
    app.request(url, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  return { service, app, post, records };
}

it('round trips versioned records and exposes current sources without verifying on a browser read', async () => {
  const { service, app, post, records } = setup();
  expect((await post(session, save)).status).toBe(404);
  await service.createThread(null, { clientOperationId: operationId() });
  await post(base + '/teams', {
    type: 'setEnabled',
    enabled: true,
    expectedVersion: 0,
    requestKey: 'enable',
  });
  const { teamId } = await (
    await post(base + '/teams', {
      type: 'createTeam',
      name: 'Team',
      leaderThreadId: 'thread-1',
      memberThreadIds: [],
      requestKey: 'create',
    })
  ).json();
  const team = base + '/teams/' + teamId + '/instructions';
  for (const url of [instance, team, session]) {
    const res = await app.request(url);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({
      version: 0,
      enabled: true,
      content: '',
      updatedAt: null,
    });
    const attempts = await Promise.all([post(url, save), post(url, save)]);
    expect(attempts.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(await attempts.find((a) => a.status === 409)!.json()).toMatchObject({
      error: { code: 'INSTRUCTIONS_CONFLICT' },
    });
    const current = await (await app.request(url)).json();
    expect(current).toMatchObject({ version: 1, content: 'private text' });
    expect(await attempts.find((a) => a.status === 200)!.json()).toEqual(current);
  }
  await post(session, { ...save, enabled: false, expectedVersion: 1 });
  await post(team, { ...save, content: '', expectedVersion: 1 });
  const current = await (await app.request(session + '/effective')).json();
  expect(current).toMatchObject({
    threadId: 'thread-1',
    status: 'pending',
    layers: [
      { scope: 'instance', version: 1, content: save.content },
      {
        scope: 'team',
        version: 2,
        teamId,
        isDefault: true,
        content: (await (await app.request(team)).json()).defaultContent,
      },
      { scope: 'session', version: 2, enabled: false, content: '' },
    ],
  });
  expect(
    records.some(
      (entry) => entry.event === 'http.failed' && entry.errorCode === 'INSTRUCTIONS_CONFLICT',
    ),
  ).toBe(true);
  expect(JSON.stringify(records)).not.toContain(save.content);
});
it('rejects stale identities, origin and input overrides, malformed text and maintenance writes', async () => {
  const { service, post } = setup();
  expect((await post(instance, save, 'https://wrong.invalid')).status).toBe(403);
  for (const overrides of [
    { threadId: 'another' },
    { expectedVersion: -1 },
    { enabled: 1 },
    { content: 'x'.repeat(8001) },
    { content: '\0' },
    { content: '\ud800' },
  ])
    expect((await post(instance, { ...save, ...overrides })).status).toBe(400);
  service.setMaintenance(true, 'backup');
  expect((await post(instance, save)).status).toBe(503);
  const stale = setup(async () => ({ expiresAt: 0 }));
  expect((await stale.post(instance, save)).status).toBe(401);
  expect(stale.service.instructions.read({ scope: 'instance' }).version).toBe(0);
});
