import { mkdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { preferences } from '../../src/server/db/schema.js';
import { createApp } from '../../src/server/http.js';
import * as files from '../../src/server/local-files.js';
import { GatewayService } from '../../src/server/service.js';
import type { PreviewAccessSettings } from '../../src/shared/preview-access.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

const origin = 'http://127.0.0.1:8787';
const endpoint = origin + '/api/settings/preview-access';
const resources: ReturnType<typeof harness>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const resource of resources.splice(0)) resource.close();
});

async function setup() {
  // Keep the test's host directories outside the standard roots even on CI under /tmp.
  vi.spyOn(files, 'temporaryFileRoots').mockReturnValue([]);
  const { logger, records } = captureLogger();
  const resource = harness(logger, { withUnassigned: true });
  resources.push(resource);
  const { service, directory, project } = resource;
  const config = parseConfig(
    { projects: [{ id: 'project', name: 'Test', path: project }] },
    join(directory, 'config.json'),
  );
  const app = createApp({ config, service, logger, staticDir: directory });
  const create = async (projectId: string | null) => {
    const op = await service.createThread(projectId, { clientOperationId: operationId() });
    return (op.result as { threadId: string }).threadId;
  };
  const thread = await create('project');
  const host = join(directory, 'private-project-exports');
  const sibling = host + '-old';
  for (const dir of [host, sibling]) {
    mkdirSync(dir);
    writeFileSync(join(dir, 'doc.md'), '# test');
  }
  const snapshot = async () =>
    (await (await app.request(endpoint)).json()) as PreviewAccessSettings;
  const save = (input: unknown) =>
    app.request(endpoint, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  const url = (kind: string, path: string, id = thread) =>
    origin + `/api/threads/${id}/${kind}?${new URLSearchParams({ path })}`;
  return { ...resource, records, app, thread, create, snapshot, save, host, sibling, url };
}

it('defaults old installs to standard and rechecks grants for every open, range and image validator', async () => {
  const { snapshot, save, host, sibling, app, url, project, records, service } = await setup();
  const runtime = vi.fn();
  service.subscribeRuntime(runtime);
  const initial = await snapshot();
  expect(initial).toMatchObject({ mode: 'standard', directories: [] });
  const doc = url('markdown', join(host, 'doc.md'));
  const other = url('markdown', join(sibling, 'doc.md'));
  const image = url('images', join(host, 'picture.png'));
  const video = url('video', join(host, 'clip.mp4'));
  const range = { headers: { Range: 'bytes=0-1' } };
  writeFileSync(join(host, 'picture.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  writeFileSync(join(host, 'clip.mp4'), '012345');
  writeFileSync(join(project, 'safe.md'), 'ok');
  expect((await app.request(doc)).status).toBe(403);
  expect((await save({ ...initial, mode: 'custom', directories: [host] })).status).toBe(200);
  expect(runtime).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'runtime',
      payload: expect.objectContaining({ previewAccessRevision: (await snapshot()).revision }),
    }),
  );
  expect(JSON.stringify(runtime.mock.calls)).not.toContain('private-project-exports');
  expect((await app.request(doc)).status).toBe(200);
  expect((await app.request(other)).status).toBe(403);
  const etag = (await app.request(image)).headers.get('etag')!;
  expect(etag).toBeTruthy();
  const first = await app.request(video, range);
  expect(first.status).toBe(206);
  expect(await first.text()).toBe('01');
  expect((await save({ ...initial, mode: 'full', confirmFullAccess: true })).status).toBe(409);
  await save({ ...(await snapshot()), directories: [host, sibling] });
  await save({ ...(await snapshot()), directories: [sibling] });
  expect((await app.request(other)).status).toBe(200);
  expect((await app.request(doc)).status).toBe(403);
  expect((await app.request(video, range)).status).toBe(403);
  expect((await app.request(image, { headers: { 'If-None-Match': etag } })).status).toBe(403);
  await save({ ...(await snapshot()), directories: [] });
  expect((await app.request(other)).status).toBe(403);
  expect((await app.request(url('markdown', 'safe.md'))).status).toBe(200);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'preview_access.saved',
      state: 'custom',
      count: 2,
      requestId: expect.any(String),
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({ event: 'http.failed', errorCode: 'PREVIEW_ACCESS_CONFLICT' }),
  );
  expect(JSON.stringify(records)).not.toContain('private-project-exports');
});

it('requires authentication and explicit full access even through the API, without relaxing file checks or workspace exclusions', async () => {
  const { app, snapshot, save, host, sibling, url, create, codex, service, thread, directory } =
    await setup();
  const first = await create(null);
  const second = await create(null);
  const own = codex.threads.get(first)!.cwd;
  writeFileSync(join(own, 'own.md'), 'ok');
  expect((await app.request(endpoint, { headers: { Origin: 'https://example.com' } })).status).toBe(
    403,
  );
  expect((await app.request(endpoint, { method: 'POST' })).status).toBe(403);
  const initial = await snapshot();
  const outside = url('markdown', join(sibling, 'doc.md'), first);
  expect((await app.request(outside)).status).toBe(403);
  expect((await save({ ...initial, mode: 'full' })).status).toBe(400);
  expect(await snapshot()).toEqual(initial);
  await save({ ...initial, mode: 'custom', directories: [directory] });
  symlinkSync(join(own, 'own.md'), join(host, 'escape.md'));
  for (const mode of ['custom', 'full']) {
    if (mode === 'full')
      expect((await save({ ...(await snapshot()), mode, confirmFullAccess: true })).status).toBe(
        200,
      );
    expect((await app.request(outside)).status).toBe(200);
    expect((await app.request(url('markdown', 'own.md', first))).status).toBe(200);
    for (const id of [thread, second]) {
      for (const path of [join(own, 'own.md'), join(host, 'escape.md')])
        expect((await app.request(url('markdown', path, id))).status).toBe(403);
    }
  }
  await expect(service.getThreadMarkdown(thread, join(host, 'script.sh'))).rejects.toMatchObject({
    status: 415,
  });
  await expect(service.getThreadMarkdown(thread, join(host, 'missing.md'))).rejects.toMatchObject({
    status: 404,
  });
  await save({ ...(await snapshot()), mode: 'standard' });
  expect((await app.request(outside)).status).toBe(403);
});

it('rejects invalid and root aliases atomically, pins directory aliases across restart and excludes symlink escapes', async () => {
  const {
    snapshot,
    save,
    host,
    sibling,
    app,
    url,
    thread,
    store,
    codex,
    projects,
    service,
    records,
  } = await setup();
  const initial = await snapshot();
  const root = parse(host).root;
  const rootLink = join(host, 'root-link');
  symlinkSync(root, rootLink, 'dir');
  for (const path of [
    root,
    rootLink,
    join(host, 'doc.md'),
    'relative',
    'https://host',
    '',
    host + '\0',
    host + '-missing',
  ]) {
    expect((await save({ ...initial, mode: 'custom', directories: [host, path] })).status).toBe(
      400,
    );
    expect(await snapshot()).toEqual(initial);
  }
  const alias = join(sibling, 'alias');
  symlinkSync(host, alias, 'dir');
  symlinkSync(join(sibling, 'doc.md'), join(host, 'other.md'));
  writeFileSync(join(host, 'script.sh'), 'private');
  symlinkSync(join(host, 'script.sh'), join(host, 'secret.md'));
  const result = await save({ ...initial, mode: 'custom', directories: [alias, alias] });
  expect(result.status).toBe(200);
  expect((await snapshot()).directories).toEqual([alias]);
  for (const base of [alias, realpathSync(host)])
    expect((await app.request(url('markdown', join(base, 'doc.md')))).status).toBe(200);
  expect((await app.request(url('markdown', join(alias, 'other.md')))).status).toBe(403);
  expect((await app.request(url('markdown', join(alias, 'secret.md')))).status).toBe(415);
  unlinkSync(alias);
  symlinkSync(sibling, alias, 'dir');
  expect((await save(await snapshot())).status).toBe(400);
  expect(JSON.stringify(records)).not.toContain('private-project-exports');
  await service.shutdown();
  const restarted = new GatewayService({ store, projects, codex });
  try {
    await expect(restarted.getThreadMarkdown(thread, join(alias, 'doc.md'))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      restarted.getThreadMarkdown(thread, join(realpathSync(host), 'doc.md')),
    ).resolves.toMatchObject({ content: '# test' });
  } finally {
    await restarted.shutdown();
  }
});

it('falls back to standard on malformed persisted grants', async () => {
  const { store, projects, codex, service, host, thread } = await setup();
  await service.shutdown();
  store.database
    .insert(preferences)
    .values({
      key: 'gateway.preview-access',
      value: { mode: 'full', roots: [{ path: '/', canonicalRoot: '/' }] },
    })
    .run();
  const { logger, records } = captureLogger();
  const restarted = new GatewayService({ store, projects, codex, logger });
  try {
    expect(restarted.previewAccess.snapshot().mode).toBe('standard');
    await expect(restarted.getThreadMarkdown(thread, join(host, 'doc.md'))).rejects.toMatchObject({
      status: 403,
    });
    expect(records).toContainEqual(
      expect.objectContaining({ event: 'preview_access.invalid', outcome: 'standard' }),
    );
  } finally {
    await restarted.shutdown();
  }
});
