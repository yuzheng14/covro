import { renameSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

function fixture() {
  const { logger, records } = captureLogger();
  const { service, codex, project, directory, close } = harness(logger, { withUnassigned: true });
  const config = parseConfig(
    { projects: [{ id: 'project', name: 'Test', path: project }] },
    join(directory, 'config.json'),
  );
  const app = createApp({ config, service, staticDir: directory, logger });
  const unassigned = async () => {
    const op = await service.createThread(null, { clientOperationId: operationId() });
    return codex.readThreadMetadata((op.result as { threadId: string }).threadId);
  };
  const policy = (mode: 'standard' | 'custom' | 'full') =>
    service.previewAccess.save({
      revision: service.previewAccess.version,
      mode,
      directories: [project],
      confirmFullAccess: mode === 'full',
    });
  const request = (id: string, path: string, method = 'HEAD', view = 'a'.repeat(32)) =>
    app.request(
      `http://127.0.0.1:8787/api/threads/${id}/download?${new URLSearchParams({ path, view })}`,
      {
        method,
        headers: { Range: 'bytes=1-3' },
      },
    );
  return { request, unassigned, policy, service, project, records, close };
}

it('rechecks the thread, allowed roots and file identity when the browser saves an attachment', async () => {
  const { request, unassigned, project, records, policy, close } = fixture();
  try {
    const { id } = await unassigned();
    const other = await unassigned();
    const name = "模型 #1's.v2.3mf";
    const path = join(project, name);
    const bytes = Buffer.from([80, 75, 0, 255, 10]);
    writeFileSync(path, bytes);
    const denied = async (response: Response, status: number) => {
      expect(response.status).toBe(status);
      expect(response.headers.has('content-disposition')).toBe(false);
    };
    await denied(await request(id, path), 403);
    await policy('custom');
    await denied(await request(id, path, 'GET'), 409);
    const head = await request(id, path);
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(head.headers.get('content-length')).toBe(String(bytes.length));
    await denied(await request(other.id, path, 'GET'), 409);
    await policy('standard');
    await denied(await request(id, path, 'GET'), 403);
    await policy('custom');
    const save = await request(id, path, 'GET');
    expect(save.status).toBe(200);
    expect(save.headers.get('cache-control')).toBe('private, no-store');
    expect(save.headers.get('content-type')).toBe('application/octet-stream');
    expect(save.headers.get('x-content-type-options')).toBe('nosniff');
    expect(save.headers.get('content-security-policy')).toContain('sandbox');
    expect(save.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''" + encodeURIComponent(name).replace("'", '%27'),
    );
    expect(save.headers.get('content-disposition')).not.toContain(project);
    expect(Buffer.from(await save.arrayBuffer())).toEqual(bytes);
    renameSync(path, path + '.old');
    writeFileSync(path, bytes);
    await denied(await request(id, path, 'GET'), 409);
    const log = JSON.stringify(records);
    expect(log).toContain('http.failed');
    expect(log).not.toContain(name);
    expect(log).not.toContain(encodeURIComponent(name));
    expect(log).not.toContain(project);
  } finally {
    close();
  }
});

it('excludes directories, external URLs and other private workspaces, including through aliases', async () => {
  const { request, unassigned, project, policy, close } = fixture();
  try {
    const { id, cwd } = await unassigned();
    const other = await unassigned();
    const hidden = join(other.cwd, 'private.zip');
    writeFileSync(hidden, 'private');
    symlinkSync(other.cwd, join(cwd, 'alias'), 'junction');
    writeFileSync(join(project, 'out.zip'), 'outside');
    symlinkSync(project, join(cwd, 'outside'), 'junction');
    expect((await request(id, 'outside/out.zip')).status).toBe(403);
    expect((await request(id, 'https://example.org/file.zip')).status).toBe(400);
    expect((await request(id, 'missing.bin')).status).toBe(404);
    expect([403, 415]).toContain((await request(id, cwd)).status);
    for (const mode of ['custom', 'full'] as const) {
      await policy(mode);
      expect((await request(id, hidden)).status).toBe(403);
      expect((await request(id, 'alias/private.zip')).status).toBe(403);
    }
  } finally {
    close();
  }
});

it('streams original bytes independently of the preview format, including empty and large files', async () => {
  const { request, unassigned, service, close } = fixture();
  try {
    const { id, cwd } = await unassigned();
    for (const [i, name] of [
      'LICENSE',
      'empty',
      'unreadable.txt',
      'example.html',
      'photo.png',
    ].entries()) {
      const bytes = name === 'empty' ? Buffer.alloc(0) : Buffer.from([0, 255, 128, 3, 4]);
      writeFileSync(join(cwd, name), bytes);
      const view = String(i).repeat(32);
      expect((await request(id, name, 'HEAD', view)).status).toBe(200);
      const response = await request(id, name, 'GET', view);
      expect(response.headers.get('content-disposition')).toContain('attachment;');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    }
    const file = join(cwd, 'large.zip');
    writeFileSync(file, 'original');
    truncateSync(file, 512 * 1024 * 1024);
    const open = vi.spyOn(service, 'openThreadDownload');
    expect((await request(id, file)).status).toBe(200);
    expect((await open.mock.results.at(-1)!.value).file.fd).toBe(-1);
    const large = await request(id, file, 'GET');
    expect(large.headers.get('content-length')).toBe(String(512 * 1024 * 1024));
    const reader = large.body!.getReader();
    expect((await reader.read()).value?.length).toBeLessThanOrEqual(65536);
    const handle = (await open.mock.results.at(-1)!.value).file;
    await reader.cancel();
    await expect.poll(() => handle.fd).toBe(-1);
  } finally {
    close();
  }
});
