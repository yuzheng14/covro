import { mkdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/http.js';
import { parseConfig } from '../../src/server/config.js';
import { AppError } from '../../src/shared/errors.js';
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
  const url = (path: string) =>
    `http://127.0.0.1:8787/api/threads/${threadId}/video?${new URLSearchParams({ path })}`;
  const app = createApp({ config, service, staticDir: directory });
  return { ...resource, config, app, url, threadId };
}

it('serves full, open-ended, closed, suffix and unsatisfiable byte ranges with private headers', async () => {
  const { app, project, url } = await setup();
  writeFileSync(join(project, 'sample.MP4'), '0123456789');
  for (const [range, status, content, contentRange] of [
    [undefined, 200, '0123456789', null],
    ['bytes=2-4', 206, '234', 'bytes 2-4/10'],
    ['bytes=6-', 206, '6789', 'bytes 6-9/10'],
    ['bytes=-2', 206, '89', 'bytes 8-9/10'],
    ['bytes=8-99999999999999999999', 206, '89', 'bytes 8-9/10'],
    ['bytes=-99', 206, '0123456789', 'bytes 0-9/10'],
    ['bytes=0-1,3-4', 200, '0123456789', null],
    ['items=0-2', 200, '0123456789', null],
    ['bytes=9-8', 416, '', 'bytes */10'],
    ['bytes=10-', 416, '', 'bytes */10'],
    ['bytes=-0', 416, '', 'bytes */10'],
    ['bytes=-', 416, '', 'bytes */10'],
  ] as const) {
    const response = await app.request(url('sample.MP4'), {
      headers: range ? { Range: range } : {},
    });
    expect(response.status, range).toBe(status);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('content-range')).toBe(contentRange);
    if (status !== 416) expect(response.headers.get('content-length')).toBe(String(content.length));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe(content);
  }

  const stale = await app.request(url('sample.MP4'), {
    headers: { Range: 'bytes=0-1', 'If-Range': '"unknown"' },
  });
  expect(stale.status).toBe(200);
  expect(await stale.text()).toBe('0123456789');
});

it('bounds reads to the selected interval and releases the descriptor on HEAD, EOF or cancellation', async () => {
  const { app, service, project, url } = await setup();
  const open = vi.spyOn(service, 'openThreadVideo');
  const path = join(project, 'large.webm');
  writeFileSync(path, 'begin');
  const size = 512 * 1024 * 1024;
  truncateSync(path, size);

  const head = await app.request(url('large.webm'), {
    method: 'HEAD',
    headers: { Range: 'bytes=0-4' },
  });
  expect(head.status).toBe(200);
  expect(head.headers.get('content-type')).toBe('video/webm');
  expect(head.headers.get('cache-control')).toBe('private, no-store');
  expect(head.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  expect(head.headers.get('x-content-type-options')).toBe('nosniff');
  expect(head.headers.get('content-length')).toBe(String(size));
  expect(await head.text()).toBe('');
  expect((await open.mock.results.at(-1)!.value).file.fd).toBe(-1);

  const last = await app.request(url('large.webm'), { headers: { Range: 'bytes=-4' } });
  expect(last.status).toBe(206);
  expect(last.headers.get('content-range')).toBe(`bytes ${size - 4}-${size - 1}/${size}`);
  expect(new Uint8Array(await last.arrayBuffer())).toEqual(new Uint8Array(4));
  await expect.poll(async () => (await open.mock.results.at(-1)!.value).file.fd).toBe(-1);

  const response = await app.request(url('large.webm'));
  const reader = response.body!.getReader();
  expect((await reader.read()).value?.length).toBeLessThanOrEqual(64 * 1024);
  const { file } = await open.mock.results.at(-1)!.value;
  await reader.cancel();
  await expect.poll(() => file.fd).toBe(-1);
});

it('rechecks authentication and session scope on every range, including after project removal', async () => {
  const { service, config, codex, directory, project, url } = await setup();
  const stat = vi.spyOn(service, 'openThreadVideo');
  let authorized = false;
  const app = createApp({
    config,
    service,
    staticDir: directory,
    authenticate: async () => {
      if (!authorized) throw new AppError('AUTH_REQUIRED', 'Sign in', 401);
      return { subject: 'viewer' };
    },
  });
  const headers = { Range: 'bytes=0-1' };
  writeFileSync(join(project, 'saved.mp4'), 'data');
  expect((await app.request(url('saved.mp4'), { headers })).status).toBe(401);
  const unauthorized = await app.request(url('saved.mp4'), { method: 'HEAD' });
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.has('X-Covro-Media-Error')).toBe(false);
  expect(stat).not.toHaveBeenCalled();
  authorized = true;
  const response = await app.request(url('saved.mp4'), { headers });
  expect(response.status).toBe(206);
  expect(await response.text()).toBe('da');

  // Another session's dedicated workspace is excluded even inside server temp.
  const op = await service.createThread(null, { clientOperationId: operationId() });
  const { threadId } = op.result as { threadId: string };
  const { cwd } = await codex.readThreadMetadata(threadId);
  writeFileSync(join(cwd, 'private.mp4'), 'other session');
  symlinkSync(join(cwd, 'private.mp4'), join(project, 'alias.mp4'));
  for (const path of [join(cwd, 'private.mp4'), 'alias.mp4']) {
    const denied = await app.request(url(path), { headers });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: 'VIDEO_OUTSIDE_PROJECT' } });
    expect(denied.headers.has('X-Covro-Media-Error')).toBe(false);
    const head = await app.request(url(path), { method: 'HEAD' });
    expect(head.status).toBe(403);
    expect(head.headers.get('X-Covro-Media-Error')).toBe('VIDEO_OUTSIDE_PROJECT');
    expect(await head.text()).toBe('');
  }

  service.removeProject('project');
  expect((await app.request(url('saved.mp4'), { headers })).status).toBe(404);
});

it('reports missing or unsupported files and rejects non-regular files on GET and HEAD', async () => {
  const { app, project, url } = await setup();
  mkdirSync(join(project, 'directory.mp4'));
  writeFileSync(join(project, 'empty.mp4'), '');
  for (const [path, status, code] of [
    ['missing.mp4', 404, 'VIDEO_NOT_FOUND'],
    ['directory.mp4', 415, 'VIDEO_NOT_FILE'],
    ['clip.mkv', 415, 'UNSUPPORTED_VIDEO_TYPE'],
    ['https://example.com/clip.mp4', 400, 'INVALID_VIDEO_PATH'],
  ] as const) {
    const response = await app.request(url(path), { headers: { Range: 'bytes=0-' } });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
    const head = await app.request(url(path), { method: 'HEAD' });
    expect(head.status).toBe(status);
    expect(await head.text()).toBe('');
  }
  const empty = await app.request(url('empty.mp4'), { headers: { Range: 'bytes=0-' } });
  expect(empty.status).toBe(416);
  expect(empty.headers.get('content-range')).toBe('bytes */0');
});

it('limits HEAD diagnostics to known codes without exposing the underlying message', async () => {
  const { app, service, url } = await setup();
  const open = vi.spyOn(service, 'openThreadVideo');
  for (const [status, code, expected] of [
    [403, 'VIDEO_UNREADABLE', 'VIDEO_UNREADABLE'],
    [409, 'VIDEO_CHANGED', 'VIDEO_CHANGED'],
    [409, 'PREVIEW_ACCESS_CHANGED', 'PREVIEW_ACCESS_CHANGED'],
    [403, 'AUDIO_UNREADABLE', null],
    [401, 'VIDEO_UNREADABLE', null],
    [403, 'PREVIEW_ACCESS_CHANGED', null],
    [403, 'UNRECOGNIZED', null],
  ] as const) {
    open.mockRejectedValueOnce(new AppError(code, 'private detail', status));
    const r = await app.request(url('example.mp4'), { method: 'HEAD' });
    expect(r.status).toBe(status);
    expect(r.headers.get('X-Covro-Media-Error')).toBe(expected);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.stringify([...r.headers])).not.toContain('private detail');
    expect(await r.text()).toBe('');
  }
});

it('never tags unrelated HEAD routes whose last parameter happens to be video', async () => {
  const { app, service } = await setup();
  vi.spyOn(service, 'getThread').mockRejectedValueOnce(
    new AppError('VIDEO_UNREADABLE', 'private detail', 403),
  );
  const r = await app.request('http://127.0.0.1:8787/api/threads/video', { method: 'HEAD' });
  expect(r.status).toBe(403);
  expect(r.headers.has('X-Covro-Media-Error')).toBe(false);
  expect(await r.text()).toBe('');
});
