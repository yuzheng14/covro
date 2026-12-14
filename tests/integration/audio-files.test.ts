import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { AppError } from '../../src/shared/errors.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

const resources: ReturnType<typeof harness>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const resource of resources.splice(0)) resource.close();
});

async function setup() {
  const resource = harness(undefined, { withUnassigned: true });
  resources.push(resource);
  const { directory, service, project } = resource;
  const config = parseConfig(
    { projects: [{ id: 'project', name: 'Test', path: project }] },
    join(directory, 'config.json'),
  );
  const op = await service.createThread('project', { clientOperationId: operationId() });
  const { threadId } = op.result as { threadId: string };
  const { logger, records } = captureLogger();
  let authorized = true;
  const app = createApp({
    config,
    service,
    staticDir: directory,
    logger,
    authenticate: async () => {
      if (!authorized) throw new AppError('AUTH_REQUIRED', 'Sign in', 401);
      return { subject: 'viewer' };
    },
  });
  const read = (path: string, init?: RequestInit) =>
    app.request(`/api/threads/${threadId}/audio?${new URLSearchParams({ path })}`, init);
  return {
    ...resource,
    read,
    records,
    revoke: () => {
      authorized = false;
    },
  };
}

it('streams supported audio containers with private range responses and path-free logs', async () => {
  const { read, project, records } = await setup();
  for (const [extension, mime] of [
    ['MP3', 'audio/mpeg'],
    ['wav', 'audio/wav'],
    ['m4a', 'audio/mp4'],
    ['ogg', 'audio/ogg'],
    ['oga', 'audio/ogg'],
    ['opus', 'audio/ogg'],
    ['FLAC', 'audio/flac'],
  ] as const) {
    const file = 'private-recording #1%20.' + extension;
    writeFileSync(join(project, file), '0123456789');
    const response = await read(file, { headers: { Range: 'bytes=2-4' } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe(mime);
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(response.headers.get('content-length')).toBe('3');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await response.text()).toBe('234');
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'http.completed',
        requestId: response.headers.get('x-request-id'),
        route: '/api/threads/:threadId/audio',
        method: 'GET',
        status: 206,
      }),
    );
  }
  const failure = await read(join(project, 'private-recording.mp3'), { method: 'HEAD' });
  expect(failure.status).toBe(404);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'http.failed',
      requestId: failure.headers.get('x-request-id'),
      errorCode: 'AUDIO_NOT_FOUND',
      status: 404,
    }),
  );
  expect(JSON.stringify(records)).not.toContain('private-recording');
  expect(JSON.stringify(records)).not.toContain(project);
});

it('closes the authorized descriptor on HEAD, EOF, invalid ranges and cancellation', async () => {
  const { read, project, service } = await setup();
  const open = vi.spyOn(service, 'openThreadAudio');
  const file = 'long.wav';
  const size = 512 * 1024 * 1024;
  writeFileSync(join(project, file), '');
  truncateSync(join(project, file), size);
  const descriptor = async () => (await open.mock.results.at(-1)!.value).file.fd;
  const head = await read(file, { method: 'HEAD', headers: { Range: 'bytes=2-4' } });
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe(String(size));
  expect(await head.text()).toBe('');
  expect(await descriptor()).toBe(-1);
  const tail = await read(file, { headers: { Range: 'bytes=-4' } });
  expect(tail.status).toBe(206);
  expect((await tail.arrayBuffer()).byteLength).toBe(4);
  await expect.poll(descriptor).toBe(-1);
  const invalid = await read(file, { headers: { Range: `bytes=${size}-` } });
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get('content-range')).toBe(`bytes */${size}`);
  expect(await descriptor()).toBe(-1);
  const stream = await read(file, { headers: { Range: 'bytes=1024-' } });
  const reader = stream.body!.getReader();
  expect((await reader.read()).value?.length).toBeLessThanOrEqual(64 * 1024);
  await reader.cancel();
  await expect.poll(descriptor).toBe(-1);
});

it('rechecks identity and workspace boundaries for diagnostics and subsequent ranges', async () => {
  const { read, project, service, codex, revoke, records } = await setup();
  const op = await service.createThread(null, { clientOperationId: operationId() });
  const { threadId } = op.result as { threadId: string };
  const { cwd } = await codex.readThreadMetadata(threadId);
  const other = join(cwd, 'other.mp3');
  writeFileSync(other, 'private');
  symlinkSync(other, join(project, 'alias.mp3'));
  mkdirSync(join(project, 'directory.wav'));
  writeFileSync(join(project, 'sample.mp3'), 'data');
  const headers = { Range: 'bytes=0-1' };
  const response = await read('sample.mp3', { headers });
  expect(await response.text()).toBe('da');
  for (const [path, status, code] of [
    [other, 403, 'AUDIO_OUTSIDE_PROJECT'],
    ['alias.mp3', 403, 'AUDIO_OUTSIDE_PROJECT'],
    ['missing.mp3', 404, 'AUDIO_NOT_FOUND'],
    ['directory.wav', 415, 'AUDIO_NOT_FILE'],
    ['sample.mp4', 415, 'UNSUPPORTED_AUDIO_TYPE'],
    ['https://example.com/audio.mp3', 400, 'INVALID_AUDIO_PATH'],
  ] as const) {
    const response = await read(path, { headers });
    expect(response.status).toBe(status);
    expect(response.headers.has('X-Covro-Media-Error')).toBe(false);
    expect(await response.json()).toMatchObject({ error: { code } });
    const head = await read(path, { method: 'HEAD' });
    expect(head.status).toBe(status);
    expect(head.headers.get('X-Covro-Media-Error')).toBe(status === 403 ? code : null);
    expect(JSON.stringify([...head.headers])).not.toContain(cwd);
    expect(await head.text()).toBe('');
    if (status === 403)
      expect(records).toContainEqual(
        expect.objectContaining({
          event: 'http.failed',
          requestId: head.headers.get('x-request-id'),
          route: '/api/threads/:threadId/audio',
          method: 'HEAD',
          errorCode: code,
          status,
        }),
      );
  }
  expect(JSON.stringify(records)).not.toContain(cwd);
  expect(JSON.stringify(records)).not.toContain('alias.mp3');
  const open = vi.spyOn(service, 'openThreadAudio');
  revoke();
  expect((await read('sample.mp3', { headers })).status).toBe(401);
  const revoked = await read('sample.mp3', { method: 'HEAD' });
  expect(revoked.status).toBe(401);
  expect(revoked.headers.has('X-Covro-Media-Error')).toBe(false);
  expect(open).not.toHaveBeenCalled();
});
