import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse, sep } from 'node:path';
import { generateKeyPair, SignJWT } from 'jose';
import { afterEach, expect, it, vi } from 'vitest';
import { createAuthenticator } from '../../src/server/auth.js';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import {
  MAX_LOCAL_IMAGE_BYTES,
  readLocalImage,
  temporaryImageRoots,
} from '../../src/server/images.js';
import { GatewayService } from '../../src/server/service.js';
import { harness, operationId, threadView } from './domain-helpers.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const resources: ReturnType<typeof harness>[] = [];
const temporaryDirectories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const resource of resources.splice(0)) resource.close();
  for (const directory of temporaryDirectories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

async function setup() {
  const resource = harness();
  resources.push(resource);
  const { service, directory, project } = resource;
  const config = parseConfig(
    {
      dataDir: join(directory, 'data'),
      projects: [{ id: 'project', name: 'Test', path: project }],
    },
    join(directory, 'config.json'),
  );
  const app = createApp({ config, service, staticDir: directory });
  const created = await service.createThread('project', { clientOperationId: operationId() });
  const threadId = (created.result as { threadId: string }).threadId;
  const url = (path?: string, id = threadId) =>
    `http://127.0.0.1:8787/api/threads/${id}/images${path === undefined ? '' : `?${new URLSearchParams({ path })}`}`;
  return { ...resource, config, app, threadId, url };
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

it('serves actual image bytes for absolute/relative paths, Chinese, spaces and literal percent names', async () => {
  const { app, project, url } = await setup();
  const filename = '输出 图片 100%20.png';
  writeFileSync(join(project, filename), png);
  for (const path of [filename, `./${filename}`, join(project, filename)]) {
    const response = await app.request(url(path));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(response.headers.get('Content-Length')).toBe(String(png.length));
    expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(response.headers.get('ETag')).toMatch(/^"[^"]+"$/);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  }
});

it('serves an SVG as a sandboxed attachment and revalidates the original bytes', async () => {
  const { app, project, url } = await setup();
  const name = '图表 30mm.SVG';
  const svg = [
    '\uFEFF<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- exporter metadata -->',
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
    "<svg width='30mm'\n xmlns='http://www.w3.org/2000/svg'><title>图表</title></svg>",
  ].join('\n');
  writeFileSync(join(project, name), svg);
  const image = await app.request(url(name));
  expect(image.status).toBe(200);
  expect(image.headers.get('Content-Type')).toBe('image/svg+xml');
  expect(image.headers.get('Content-Disposition')).toBe('attachment');
  expect(image.headers.get('Content-Security-Policy')).toContain('sandbox');
  expect(image.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(Buffer.from(await image.arrayBuffer())).toEqual(Buffer.from(svg));
  const etag = image.headers.get('ETag')!;
  expect((await app.request(url(name), { headers: { 'If-None-Match': etag } })).status).toBe(304);
  writeFileSync(join(project, name), '<html><svg xmlns="http://www.w3.org/2000/svg"/></html>');
  await expectError(
    await app.request(url(name), { headers: { 'If-None-Match': etag } }),
    415,
    'INVALID_IMAGE_CONTENT',
  );
});

it('checks the AVIF major or compatible brand inside the file type box', async () => {
  const { app, project, url } = await setup();
  const file = join(project, 'frame.avif');
  for (const value of [
    '\x00\x00\x00\x14ftypmif1\x00\x00\x00\x00avif',
    '\x00\x00\x00\x10ftypavis\x00\x00\x00\x00',
  ]) {
    writeFileSync(file, value);
    expect((await app.request(url('frame.avif'))).headers.get('Content-Type')).toBe('image/avif');
  }
  for (const value of [
    '\x00\x00\x00\x10ftypheicavifavif',
    '\x00\x00\x00\x30ftypavif\x00\x00\x00\x00',
    'ftypavif',
  ]) {
    writeFileSync(file, value);
    await expectError(await app.request(url('frame.avif')), 415, 'INVALID_IMAGE_CONTENT');
  }
});

it('revalidates matching strong, weak, listed and wildcard tags without an image body', async () => {
  const { app, project, url } = await setup();
  writeFileSync(join(project, 'cached.png'), png);
  const initial = await app.request(url('cached.png'));
  const etag = initial.headers.get('ETag')!;
  expect(etag).toBeTruthy();
  for (const tag of [etag, `W/${etag}`, `"other", W/${etag}, "another"`, '*']) {
    const response = await app.request(url('cached.png'), { headers: { 'If-None-Match': tag } });
    expect(response.status).toBe(304);
    expect(response.headers.get('ETag')).toBe(etag);
    expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(response.headers.get('Content-Length')).toBeNull();
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(await response.text()).toBe('');
  }
  const response = await app.request(url('cached.png'), {
    headers: { 'If-None-Match': '"other", W/"another"' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('ETag')).toBe(etag);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
});

it('invalidates same-path, same-size overwrites even when the modification time is preserved', async () => {
  const { app, project, url } = await setup();
  const path = join(project, 'cached.gif');
  const original = Buffer.from('GIF89a-first');
  const updated = Buffer.from('GIF89a-other');
  const modified = new Date('2026-01-01T00:00:00Z');
  writeFileSync(path, original);
  utimesSync(path, modified, modified);
  const before = statSync(path);
  const etag = (await app.request(url('cached.gif'))).headers.get('ETag')!;
  writeFileSync(path, updated);
  utimesSync(path, modified, modified);
  expect(statSync(path).size).toBe(before.size);
  expect(statSync(path).mtimeMs).toBe(before.mtimeMs);
  const response = await app.request(url('cached.gif'), { headers: { 'If-None-Match': etag } });
  expect(response.status).toBe(200);
  expect(response.headers.get('ETag')).not.toBe(etag);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(updated);
});

it('checks file existence and content before returning 304 and keeps errors uncacheable', async () => {
  const { app, project, url } = await setup();
  const path = join(project, 'cached.png');
  writeFileSync(path, png);
  const etag = (await app.request(url('cached.png'))).headers.get('ETag')!;
  unlinkSync(path);
  for (const tag of [etag, '*']) {
    const response = await app.request(url('cached.png'), { headers: { 'If-None-Match': tag } });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('ETag')).toBeNull();
    await expectError(response, 404, 'IMAGE_NOT_FOUND');
  }
  writeFileSync(path, 'not a PNG');
  const response = await app.request(url('cached.png'), { headers: { 'If-None-Match': etag } });
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(response.headers.get('ETag')).toBeNull();
  await expectError(response, 415, 'INVALID_IMAGE_CONTENT');
});

it('rechecks project ownership before honoring a previously valid tag', async () => {
  const { app, project, service, url } = await setup();
  writeFileSync(join(project, 'cached.png'), png);
  const etag = (await app.request(url('cached.png'))).headers.get('ETag')!;
  service.removeProject('project');
  const response = await app.request(url('cached.png'), { headers: { 'If-None-Match': etag } });
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(response.headers.get('ETag')).toBeNull();
  await expectError(response, 404, 'PROJECT_NOT_FOUND');
});

it.each([
  ['PNG', png, 'image/png'],
  ['jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
  ['jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe1]), 'image/jpeg'],
  ['gif', Buffer.from('GIF89a'), 'image/gif'],
  ['webp', Buffer.from('RIFF\x04\x00\x00\x00WEBP'), 'image/webp'],
])('checks and returns the corresponding raster type for .%s', async (extension, bytes, mime) => {
  const { app, project, url } = await setup();
  const filename = `image.${extension}`;
  writeFileSync(join(project, filename), bytes);
  const response = await app.request(url(filename));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe(mime);
});

it('resolves relative paths from the trusted session cwd and permits sibling project images', async () => {
  const { app, codex, project, url } = await setup();
  const cwd = join(project, 'nested');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'local.png'), png);
  writeFileSync(join(project, 'sibling.png'), png);
  codex.threads.set('nested-history', threadView('nested-history', cwd));
  expect((await app.request(url('local.png', 'nested-history'))).status).toBe(200);
  expect((await app.request(url('../sibling.png', 'nested-history'))).status).toBe(200);
});

it('uses persisted authorization for archived history after restarting while Codex is unavailable', async () => {
  const { app, codex, projects, project, service, store, directory, config, url, threadId } =
    await setup();
  writeFileSync(join(project, 'saved.png'), png);
  await service.setThreadArchived(threadId, { clientOperationId: operationId(), archived: true });
  codex.ready = false;
  const metadata = vi.spyOn(codex, 'readThreadMetadata').mockRejectedValue(new Error('offline'));
  const history = vi.spyOn(codex, 'readThread').mockRejectedValue(new Error('offline'));
  expect((await app.request(url('saved.png'))).status).toBe(200);
  const restarted = new GatewayService({ store, projects, codex });
  const restartedApp = createApp({ config, service: restarted, staticDir: directory });
  try {
    expect((await restartedApp.request(url('saved.png'))).status).toBe(200);
    expect(metadata).not.toHaveBeenCalled();
    expect(history).not.toHaveBeenCalled();
  } finally {
    await restarted.shutdown();
  }
});

it('allows paths and symlinks into server temp directories even outside the current project', async () => {
  const { app, projects, project, directory, url } = await setup();
  const outside = join(directory, 'project-sibling');
  mkdirSync(outside);
  writeFileSync(join(outside, 'private.png'), png);
  projects.add({ path: outside, name: 'Other project' });
  symlinkSync(outside, join(project, 'outside-directory'));
  symlinkSync(join(outside, 'private.png'), join(project, 'outside-file.png'));
  for (const path of [
    '../project-sibling/private.png',
    join(outside, 'private.png'),
    'outside-directory/private.png',
    'outside-file.png',
  ])
    expect((await app.request(url(path))).status).toBe(200);
  const encodedTraversal = url().concat('?path=%2e%2e%2fproject-sibling%2fprivate.png');
  expect((await app.request(encodedTraversal)).status).toBe(200);
});

it('serves files from the runtime temp directory and POSIX /tmp including canonical aliases', async () => {
  const { app, project, url } = await setup();
  for (const root of new Set([tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])])) {
    const directory = mkdtempSync(join(root, 'codex-image-temp-'));
    temporaryDirectories.push(directory);
    const path = join(directory, '临时 图片.png');
    writeFileSync(path, png);
    for (const spelling of [path, realpathSync(path)]) {
      const response = await app.request(url(spelling));
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    }
    writeFileSync(join(project, 'project.png'), png);
    const linked = join(directory, 'project-link.png');
    symlinkSync(join(project, 'project.png'), linked);
    expect((await app.request(url(linked))).status).toBe(200);
  }
});

it('rejects traversal, sibling prefixes and symlink escape beyond the authorized root union', async () => {
  const { project, directory } = await setup();
  const temporary = join(directory, 'trusted-temp');
  const outside = join(directory, 'trusted-temp-sibling');
  mkdirSync(temporary);
  mkdirSync(outside);
  writeFileSync(join(outside, 'private.png'), png);
  symlinkSync(outside, join(project, 'outside-directory'));
  symlinkSync(join(outside, 'private.png'), join(temporary, 'outside-file.png'));
  const scope = {
    cwd: realpathSync(project),
    roots: [project, temporary].map((path) => ({
      canonicalRoot: realpathSync(path),
      aliases: [path],
    })),
  };
  for (const path of [
    '../trusted-temp-sibling/private.png',
    join(outside, 'private.png'),
    'outside-directory/private.png',
    join(temporary, 'outside-file.png'),
  ])
    await expect(readLocalImage(path, scope)).rejects.toMatchObject({
      code: 'IMAGE_OUTSIDE_PROJECT',
      status: 403,
    });
});

it.skipIf(process.platform === 'win32')(
  'rejects HTTP paths and symlinks beyond project/temp roots',
  async () => {
    const { app, project, url } = await setup();
    symlinkSync('/etc/hosts', join(project, 'outside-file.png'));
    await expectError(await app.request(url('outside-file.png')), 403, 'IMAGE_OUTSIDE_PROJECT');
    const response = await app.request(`${url('/etc/private.png')}&root=/&cwd=/etc`);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'IMAGE_OUTSIDE_PROJECT',
        message: '图片路径超出允许的预览目录',
      },
    });
    expect(response.status).toBe(403);
    const traversal = `${'../'.repeat(project.split(sep).length)}etc/private.png`;
    const encodedTraversal = url().concat('?path=', traversal.replaceAll('../', '%2e%2e%2f'));
    await expectError(await app.request(encodedTraversal), 403, 'IMAGE_OUTSIDE_PROJECT');
  },
);

it('captures canonical temp aliases once and does not broaden scope when an alias changes', async () => {
  const { directory } = await setup();
  const original = join(directory, 'original-temp');
  const replacement = join(directory, 'replacement-temp');
  const alias = join(directory, 'temp-alias');
  mkdirSync(original);
  mkdirSync(replacement);
  writeFileSync(join(original, 'image.png'), png);
  writeFileSync(join(replacement, 'image.png'), png);
  symlinkSync(original, alias);
  vi.stubEnv(process.platform === 'win32' ? 'TEMP' : 'TMPDIR', alias);
  const roots = temporaryImageRoots().filter((root) => root.aliases.includes(alias));
  expect(roots).toEqual([{ canonicalRoot: realpathSync(original), aliases: [alias] }]);
  expect((await readLocalImage(join(alias, 'image.png'), { cwd: original, roots })).bytes).toEqual(
    png,
  );
  unlinkSync(alias);
  symlinkSync(replacement, alias);
  await expect(
    readLocalImage(join(alias, 'image.png'), { cwd: original, roots }),
  ).rejects.toMatchObject({ code: 'IMAGE_OUTSIDE_PROJECT' });
});

it('never authorizes filesystem roots, relative paths, files or unavailable temp directories', async () => {
  const { directory } = await setup();
  const file = join(directory, 'file.png');
  const rootAlias = join(directory, 'root-alias');
  writeFileSync(file, png);
  symlinkSync(parse(directory).root, rootAlias);
  for (const invalid of [
    parse(directory).root,
    rootAlias,
    'relative-temp',
    file,
    join(directory, 'missing'),
  ]) {
    vi.stubEnv(process.platform === 'win32' ? 'TEMP' : 'TMPDIR', invalid);
    const roots = temporaryImageRoots();
    expect(roots.every((root) => root.canonicalRoot !== parse(root.canonicalRoot).root)).toBe(true);
    expect(roots.flatMap((root) => root.aliases)).not.toContain(invalid);
  }
});

it('rejects an unregistered session and a removed owning project', async () => {
  const { app, codex, directory, service, project, url } = await setup();
  const outside = join(directory, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'private.png'), png);
  codex.threads.set('unregistered', threadView('unregistered', outside));
  await expectError(
    await app.request(url('private.png', 'unregistered')),
    403,
    'PROJECT_OWNERSHIP',
  );
  writeFileSync(join(project, 'saved.png'), png);
  service.removeProject('project');
  await expectError(await app.request(url('saved.png')), 404, 'PROJECT_NOT_FOUND');
});

it('does not trust a cwd query parameter or permit URL, network, control-character and oversized paths', async () => {
  const { app, project, url } = await setup();
  for (const path of [
    undefined,
    '',
    'file:///etc/private.png',
    'file://remote/private.png',
    'https://example.com/image.png',
    'data:image/png;base64,AAAA',
    '//remote/image.png',
    '\\\\remote\\image.png',
    'image\0.png',
    'x'.repeat(4097),
  ])
    await expectError(await app.request(url(path)), 400, 'INVALID_IMAGE_PATH');
  writeFileSync(join(project, 'saved.png'), png);
  expect((await app.request(`${url('saved.png')}&cwd=/etc`)).status).toBe(200);
});

it('reports missing files, directories, unsupported types, mismatched signatures and oversized files', async () => {
  const { app, project, url } = await setup();
  mkdirSync(join(project, 'directory.png'));
  writeFileSync(join(project, 'active.svg'), '<svg onload="alert(1)"/>');
  writeFileSync(join(project, 'wrong.ico'), png);
  writeFileSync(join(project, 'wrong.bmp'), 'BM');
  writeFileSync(join(project, 'unsupported.tiff'), 'II');
  writeFileSync(join(project, 'pretend.png'), '<html>not an image</html>');
  writeFileSync(join(project, 'wrong.jpeg'), png);
  writeFileSync(
    join(project, 'wrong.gif'),
    Buffer.from('GIF89a').map((byte) => byte | 0x80),
  );
  writeFileSync(join(project, 'empty.png'), '');
  writeFileSync(join(project, 'huge.png'), png);
  truncateSync(join(project, 'huge.png'), MAX_LOCAL_IMAGE_BYTES + 1);
  for (const [path, status, code] of [
    ['missing.png', 404, 'IMAGE_NOT_FOUND'],
    ['directory.png', 415, 'IMAGE_NOT_FILE'],
    ['active.svg', 415, 'INVALID_IMAGE_CONTENT'],
    ['wrong.ico', 415, 'INVALID_IMAGE_CONTENT'],
    ['wrong.bmp', 415, 'INVALID_IMAGE_CONTENT'],
    ['unsupported.tiff', 415, 'UNSUPPORTED_IMAGE_TYPE'],
    ['pretend.png', 415, 'INVALID_IMAGE_CONTENT'],
    ['wrong.jpeg', 415, 'INVALID_IMAGE_CONTENT'],
    ['wrong.gif', 415, 'INVALID_IMAGE_CONTENT'],
    ['empty.png', 415, 'INVALID_IMAGE_CONTENT'],
    ['huge.png', 413, 'IMAGE_TOO_LARGE'],
  ] as const) {
    const response = await app.request(url(path));
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    await expectError(response, status, code);
  }
});

it.skipIf(process.getuid?.() === 0)('reports a file that is not readable', async () => {
  const { app, project, url } = await setup();
  const path = join(project, 'unreadable.png');
  writeFileSync(path, png);
  const etag = (await app.request(url(path))).headers.get('ETag')!;
  chmodSync(path, 0);
  try {
    const response = await app.request(url(path), { headers: { 'If-None-Match': etag } });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('ETag')).toBeNull();
    await expectError(response, 403, 'IMAGE_UNREADABLE');
  } finally {
    chmodSync(path, 0o600);
  }
});

it('enforces host/origin validation and Cloudflare authentication before reading files', async () => {
  const { app, service, directory, project, url } = await setup();
  writeFileSync(join(project, 'saved.png'), png);
  const etag = (await app.request(url('saved.png'))).headers.get('ETag')!;
  const read = vi.spyOn(service, 'getThreadImage');
  await expectError(
    await app.request(url('saved.png'), {
      headers: { Host: 'foreign.invalid', 'If-None-Match': etag },
    }),
    403,
    'INVALID_HOST',
  );
  await expectError(
    await app.request(url('saved.png'), {
      headers: { Origin: 'https://foreign.invalid', 'If-None-Match': etag },
    }),
    403,
    'INVALID_ORIGIN',
  );
  const config = parseConfig(
    {
      publicOrigin: ['https://codex.example.com'],
      auth: {
        mode: 'cloudflare-access',
        issuer: 'https://team.cloudflareaccess.com',
        audience: 'app-aud',
      },
    },
    join(directory, 'config.json'),
  );
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const accessApp = createApp({
    config,
    service,
    staticDir: directory,
    authenticate: createAuthenticator(config, publicKey),
  });
  const accessUrl = url('saved.png').replace('http://127.0.0.1:8787', 'https://codex.example.com');
  await expectError(
    await accessApp.request(accessUrl, { headers: { 'If-None-Match': etag } }),
    401,
    'UNAUTHENTICATED',
  );
  expect(read).not.toHaveBeenCalled();
  const token = await new SignJWT({ sub: 'owner' })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://team.cloudflareaccess.com')
    .setAudience('app-aud')
    .setExpirationTime('1h')
    .sign(privateKey);
  expect(
    (await accessApp.request(accessUrl, { headers: { 'cf-access-jwt-assertion': token } })).status,
  ).toBe(200);
});

it('serves default and custom generated images only for the current Codex output', async () => {
  const { app, codex, directory, project, url } = await setup();
  const filename = 'nested/输出 #1%20.png';
  const home = join(directory, 'home');
  const defaultHome = join(home, '.codex');
  const customHome = join(home, 'custom');
  const defaultRoot = join(defaultHome, 'generated_images');
  const customRoot = join(customHome, 'generated_images');
  for (const root of [defaultRoot, customRoot]) {
    mkdirSync(join(root, 'nested'), { recursive: true });
    writeFileSync(join(root, filename), png);
  }
  writeFileSync(join(project, 'ordinary.png'), png);
  const directoryMatches = vi.fn(async () => true);
  const isCurrent = vi.fn(() => true);
  let activeHome = defaultHome;
  codex.imageOutput = () => ({ home: activeHome, userHome: home, isCurrent, directoryMatches });
  for (const path of [`~/.codex/generated_images/${filename}`, join(defaultRoot, filename)]) {
    const response = await app.request(url(path));
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  }
  expect(directoryMatches).toHaveBeenCalledWith(defaultRoot, expect.anything());

  activeHome = customHome;
  for (const path of [`~/custom/generated_images/${filename}`, join(customRoot, filename)]) {
    expect((await app.request(url(path))).status).toBe(200);
  }
  await expectError(
    await app.request(url(`~/.codex/generated_images/${filename}`)),
    403,
    'IMAGE_OUTSIDE_PROJECT',
  );
  await expectError(
    await app.request(url(join(customRoot, 'missing.png')), { headers: { 'If-None-Match': '*' } }),
    404,
    'IMAGE_NOT_FOUND',
  );
  directoryMatches.mockResolvedValue(false);
  await expectError(
    await app.request(url(join(customRoot, filename))),
    409,
    'IMAGE_CODEX_HOME_UNAVAILABLE',
  );
  isCurrent.mockReturnValue(false);
  await expectError(
    await app.request(url(`~/custom/generated_images/${filename}`)),
    409,
    'IMAGE_CODEX_HOME_UNAVAILABLE',
  );
  codex.imageOutput = undefined;
  await expectError(
    await app.request(url(`~/.codex/generated_images/${filename}`)),
    409,
    'IMAGE_CODEX_HOME_UNAVAILABLE',
  );
  expect((await app.request(url('ordinary.png'))).status).toBe(200);
});

it.skipIf(process.platform === 'win32')(
  'uses only the generated root even when the destination also has a broader allowed root',
  async () => {
    const { app, codex, directory, url } = await setup();
    const home = join(directory, 'codex');
    const root = join(home, 'generated_images');
    const outside = join(home, 'outside.png');
    const canonicalRoot = join(realpathSync(directory), 'codex', 'generated_images');
    mkdirSync(join(root, 'nested'), { recursive: true });
    writeFileSync(outside, png);
    writeFileSync(join(root, 'nested', 'image.png'), png);
    writeFileSync(join(root, 'plain.txt'), 'plain text');
    writeFileSync(join(root, 'fake.png'), '<svg />');
    symlinkSync(outside, join(root, 'escape.png'));
    symlinkSync(home, join(root, 'escape-directory'));
    symlinkSync(join(root, 'nested', 'image.png'), join(root, 'inside.png'));
    codex.imageOutput = () => ({
      home,
      userHome: directory,
      isCurrent: () => true,
      directoryMatches: async () => true,
    });

    for (const path of [
      `${root}/../outside.png`,
      `${root}/nested/../../outside.png`,
      join(root, 'escape.png'),
      join(root, 'escape-directory', 'outside.png'),
    ])
      await expectError(await app.request(url(path)), 403, 'IMAGE_OUTSIDE_PROJECT');

    const encodedTraversal = url().concat(
      '?path=',
      encodeURIComponent(root) + '%2F%2E%2E%2Foutside.png',
    );
    await expectError(await app.request(encodedTraversal), 403, 'IMAGE_OUTSIDE_PROJECT');
    await expectError(
      await app.request(url(join(root, 'plain.txt'))),
      415,
      'UNSUPPORTED_IMAGE_TYPE',
    );
    await expectError(await app.request(url(join(root, 'fake.png'))), 415, 'INVALID_IMAGE_CONTENT');

    for (const path of [join(root, 'inside.png'), join(canonicalRoot, 'nested', 'image.png')])
      expect((await app.request(url(path))).status).toBe(200);

    const isolatedScope = { cwd: directory, roots: [] };
    await expect(readLocalImage(outside, isolatedScope, codex.imageOutput())).rejects.toMatchObject(
      {
        code: 'IMAGE_OUTSIDE_PROJECT',
      },
    );
    rmSync(root, { recursive: true });
    symlinkSync(home, root);
    await expectError(
      await app.request(url(join(root, 'outside.png'))),
      403,
      'IMAGE_OUTSIDE_PROJECT',
    );
  },
);
