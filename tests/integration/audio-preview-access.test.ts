import { join } from 'node:path';
import { truncateSync, writeFileSync } from 'node:fs';
import { captureLogger } from '../fixtures/logging.js';
import { expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { harness, operationId } from './domain-helpers.js';

it('checks the current preview policy on each audio range without exposing another session workspace', async () => {
  const { service, codex, project, directory, close } = harness(undefined, {
    withUnassigned: true,
  });
  try {
    const config = parseConfig(
      { projects: [{ id: 'project', name: 'Test', path: project }] },
      join(directory, 'config.json'),
    );
    const app = createApp({ config, service, staticDir: directory });
    const unassigned = async () => {
      const op = await service.createThread(null, { clientOperationId: operationId() });
      return (op.result as { threadId: string }).threadId;
    };
    const thread = await unassigned();
    const other = await codex.readThreadMetadata(await unassigned());
    // Unassigned sessions do not implicitly share the host temp directory.
    const track = join(project, 'recording.mp3');
    const privateTrack = join(other.cwd, 'recording.mp3');
    writeFileSync(track, '12345678');
    writeFileSync(privateTrack, 'private');
    const origin = 'http://127.0.0.1:8787';
    const request = (path: string) =>
      app.request(`${origin}/api/threads/${thread}/audio?${new URLSearchParams({ path })}`, {
        headers: { Range: 'bytes=2-4' },
      });
    const settings = origin + '/api/settings/preview-access';
    const save = async (mode: 'standard' | 'custom' | 'full') => {
      const { revision } = await (await app.request(settings)).json();
      const update = await app.request(settings, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision,
          mode,
          directories: [project],
          confirmFullAccess: mode === 'full',
        }),
      });
      expect(update.status).toBe(200);
    };
    expect((await request(track)).status).toBe(403);
    for (const mode of ['custom', 'full'] as const) {
      await save(mode);
      const allowed = await request(track);
      expect(allowed.status).toBe(206);
      expect(await allowed.text()).toBe('345');
      expect((await request(privateTrack)).status).toBe(403);
      await save('standard');
      expect((await request(track)).status).toBe(403);
    }
  } finally {
    close();
  }
});

it('reopens the previewed media under the current policy, including after an interrupted download', async () => {
  const { logger, records } = captureLogger();
  const { service, project, directory, close } = harness(logger, { withUnassigned: true });
  try {
    const config = parseConfig(
      { projects: [{ id: 'project', name: 'Test', path: project }] },
      join(directory, 'config.json'),
    );
    const app = createApp({ config, service, staticDir: directory, logger });
    const op = await service.createThread(null, { clientOperationId: operationId() });
    const { threadId } = op.result as { threadId: string };
    const name = "录音 #1's.v2.mp3";
    const path = join(project, name);
    const bytes = Buffer.from('original');
    writeFileSync(path, bytes);
    const url =
      'http://127.0.0.1:8787/api/threads/' +
      threadId +
      '/audio?' +
      new URLSearchParams({ path, view: 'a'.repeat(32) });
    const download = url + '&download=1';
    const setScope = (mode: 'standard' | 'custom') =>
      service.previewAccess.save({
        revision: service.previewAccess.version,
        mode,
        directories: [project],
      });
    await setScope('custom');
    expect((await app.request(download)).status).toBe(409);
    const headers = { Range: 'bytes=1-3' };
    expect(await (await app.request(url, { headers })).text()).toBe('rig');
    const head = await app.request(download, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''" + encodeURIComponent(name).replace("'", '%27'),
    );
    expect(head.headers.get('content-disposition')).not.toContain(project);
    await setScope('standard');
    const revoked = await app.request(download);
    expect(revoked.status).toBe(403);
    expect(revoked.headers.has('content-disposition')).toBe(false);
    await setScope('custom');
    const saved = await app.request(download, { headers });
    expect(saved.status).toBe(200);
    expect(saved.headers.get('content-type')).toBe('application/octet-stream');
    expect(saved.headers.get('cache-control')).toBe('private, no-store');
    expect(saved.headers.has('content-range')).toBe(false);
    expect(Buffer.from(await saved.arrayBuffer())).toEqual(bytes);
    const open = vi.spyOn(service, 'openThreadAudio');
    truncateSync(path, 512 * 1024 * 1024);
    const stale = await app.request(download);
    expect(stale.status).toBe(409);
    expect(stale.headers.has('content-disposition')).toBe(false);
    expect((await open.mock.results.at(-1)!.value).file.fd).toBe(-1);
    const fresh = url.replace('a'.repeat(32), 'b'.repeat(32));
    expect(await (await app.request(fresh, { headers })).text()).toBe('rig');
    const large = await app.request(fresh + '&download=1');
    expect(large.headers.get('content-length')).toBe(String(512 * 1024 * 1024));
    const reader = large.body!.getReader();
    expect((await reader.read()).value?.length).toBeLessThanOrEqual(65536);
    const { file } = await open.mock.results.at(-1)!.value;
    await reader.cancel();
    await expect.poll(() => file.fd).toBe(-1);
    await expect
      .poll(() => records)
      .toContainEqual(
        expect.objectContaining({
          event: 'preview.download_interrupted',
          requestId: large.headers.get('x-request-id'),
        }),
      );
    const retry = await app.request(fresh + '&download=1');
    expect(retry.status).toBe(200);
    await retry.body!.cancel();
    expect(JSON.stringify(records)).not.toContain(name);
    expect(JSON.stringify(records)).not.toContain(project);
    expect(JSON.stringify(records)).not.toContain(encodeURIComponent(name));
  } finally {
    close();
  }
});
