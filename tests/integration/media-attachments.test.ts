import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CodexError } from '../../src/codex/transport.js';
import { AppError } from '../../src/shared/errors.js';
import { GatewayService } from '../../src/server/service.js';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { AttachmentStore } from '../../src/server/attachments.js';
import {
  MAX_AUDIO_BYTES,
  MAX_VIDEO_BYTES,
  type AttachmentOwner,
} from '../../src/shared/attachments.js';
import { captureLogger } from '../fixtures/logging.js';
import { harness, operationId } from './domain-helpers.js';

const origin = 'http://127.0.0.1:15220';
function wav(size = 64) {
  const data = Buffer.alloc(size);
  data.write('RIFF');
  data.writeUInt32LE(size - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(size - 44, 40);
  return data;
}
const contexts: ReturnType<typeof harness>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) {
    await ctx.service.shutdown();
    ctx.close();
  }
});
function setup() {
  const logs = captureLogger();
  const ctx = harness(logs.logger, { withUnassigned: true, withAttachments: true });
  contexts.push(ctx);
  Object.assign(ctx.codex, { mediaInput: true });
  const config = parseConfig(
    { publicOrigin: [origin], projects: [{ id: 'project', name: 'Test', path: ctx.project }] },
    join(ctx.directory, 'config.json'),
  );
  const app = createApp({
    service: ctx.service,
    config,
    staticDir: ctx.directory,
    logger: logs.logger,
  });
  const owner = { creationId: operationId(), projectId: 'project' };
  const send = (path: string, method: string, body: unknown) =>
    app.request(origin + path, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const put = (
    id: string,
    body: Uint8Array<ArrayBufferLike> = wav(),
    patch: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) =>
    app.request(origin + '/api/attachments/' + id, {
      method: 'PUT',
      headers: {
        Origin: origin,
        'Content-Type': 'application/octet-stream',
        'X-Covro-Attachment': encodeURIComponent(
          JSON.stringify({
            owner,
            name: 'secret 私密.wav',
            size: body.length,
            contentType: 'audio/wav',
            ...patch,
          }),
        ),
        ...headers,
      },
      body: new Uint8Array(body),
    });
  const renew = (id: string, scope: AttachmentOwner = owner, creationId?: string) =>
    send('/api/attachments/' + id + '/renew', 'POST', { owner: scope, creationId });
  const remove = (id: string, scope: AttachmentOwner = owner) =>
    send('/api/attachments/' + id, 'DELETE', { owner: scope });
  const create = async (creationId: string = operationId(), projectId: string | null = 'project') =>
    (
      (await ctx.service.createThread(projectId, { clientOperationId: creationId })).result as {
        threadId: string;
      }
    ).threadId;
  return {
    ...ctx,
    logs,
    owner,
    send,
    put,
    renew,
    remove,
    create,
    app,
    root: ctx.service.attachments.root,
  };
}

it('streams only the dedicated PUT past 512 KiB, protects its directory, and keeps logs private', async () => {
  const { app, root, logs, put, owner, create, remove, renew, service, codex } = setup();
  const id = operationId(),
    bytes = wav(620000);
  const response = await put(id, bytes);
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({
    id,
    kind: 'audio',
    name: 'secret 私密.wav',
    contentType: 'audio/wav',
    size: bytes.length,
    expiresAt: expect.any(Number),
  });
  const path = join(root, id, 'media.wav');
  expect(readFileSync(path).equals(bytes)).toBe(true);
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
  expect((await put(id)).status).toBe(409);
  expect(
    (
      await app.request(origin + '/api/attachments/' + id + '/renew', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: ' '.repeat(600000),
      })
    ).status,
  ).toBe(413);
  expect((await put(operationId(), wav(), {}, { Origin: 'https://invalid.example' })).status).toBe(
    403,
  );
  expect((await put(operationId(), wav(), {}, { 'Content-Type': 'application/json' })).status).toBe(
    415,
  );
  const threadId = await create(owner.creationId);
  const other = await create();
  expect((await renew(id, { threadId: other })).status).toBe(404);
  expect((await remove(id, { threadId: other })).status).toBe(404);
  expect((await renew(id, { threadId })).status).toBe(200);
  await service.savePreviewAccess({
    revision: service.previewAccess.version,
    mode: 'full',
    directories: [],
    confirmFullAccess: true,
  });
  for (const tid of [other, threadId])
    await expect(service.openThreadAudio(tid, path)).rejects.toMatchObject({ status: 403 });
  expect((await remove(id, { threadId })).status).toBe(204);
  expect(existsSync(path)).toBe(false);
  expect(codex.starts).toBe(0);
  expect(logs.records).toContainEqual(
    expect.objectContaining({
      event: 'attachment.ready',
      requestId: response.headers.get('X-Request-Id'),
      receivedBytes: bytes.length,
    }),
  );
  expect(JSON.stringify(logs.records)).not.toMatch(/secret|私密|media\.wav|RIFF|media-attachments/);
});

it('rejects bad format, declared and actual size, extra paths and failed streams, then accepts retry', async () => {
  const { root, put, owner, service, logs } = setup();
  const id = operationId();
  for (const [patch, status] of [
    [{ name: '../bad.wav' }, 400],
    [{ path: '/private' }, 400],
    [{ name: 'a.flac', contentType: 'audio/flac' }, 415],
    [{ name: 'a.mp4', contentType: 'video/mp4' }, 415],
    [{ contentType: 'audio/mpeg' }, 415],
    [{ size: MAX_AUDIO_BYTES + 1 }, 413],
    [{ name: 'a.mov', contentType: 'video/quicktime', size: MAX_VIDEO_BYTES + 1 }, 413],
    [{ size: 60 }, 400],
    [{ size: 70 }, 400],
  ] as const)
    expect((await put(id, wav(), patch)).status).toBe(status);
  expect((await put(id, Buffer.from('fake'))).status).toBe(415);
  const controller = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      c.enqueue(wav());
      controller.abort();
    },
  });
  const request = new Request(origin, {
    method: 'PUT',
    body: stream,
    signal: controller.signal,
    duplex: 'half',
  } as RequestInit);
  await expect(
    service.attachments.upload(
      id,
      { owner, name: 'secret.wav', size: 128, contentType: 'audio/wav' },
      request,
    ),
  ).rejects.toMatchObject({ code: 'ATTACHMENT_CANCELLED' });
  expect(readdirSync(root)).toEqual([]);
  expect((await put(id)).status).toBe(201);
  expect(logs.records).toContainEqual(
    expect.objectContaining({ event: 'http.failed', errorCode: 'ATTACHMENT_INVALID', status: 415 }),
  );
  expect(JSON.stringify(logs.records)).not.toMatch(/secret|私密|fake|RIFF/);
});

it('rebinds a failed creation only, honors renewal across restart, and removes abandoned files', async () => {
  const { root, put, owner, renew, create, store, service, directory, logs } = setup();
  const id = operationId(),
    next = operationId();
  await put(id);
  expect((await renew(id, owner, next)).status).toBe(409);
  store.accept(owner.creationId, 'thread.create', 'project', {});
  store.fail(owner.creationId, { code: 'CREATE_FAILED', message: 'failed' });
  expect((await renew(id, owner, next)).status).toBe(200);
  expect((await renew(id, owner)).status).toBe(404);
  const threadId = await create(next);
  expect((await renew(id, { ...owner, creationId: next }, operationId())).status).toBe(409);
  expect((await renew(id, { threadId })).status).toBe(200);
  expect((await renew(id, { ...owner, creationId: next })).status).toBe(404);
  service.attachments.close();
  const orphan = join(root, operationId());
  mkdirSync(orphan);
  writeFileSync(join(orphan, 'media.wav'), wav());
  const restored = new AttachmentStore(join(directory, 'data'), store, () => {}, logs.logger);
  try {
    expect(existsSync(orphan)).toBe(false);
    const renewed = restored.renew(id, { threadId });
    restored.sweep(renewed.expiresAt - 1);
    expect(existsSync(join(root, id))).toBe(true);
    restored.sweep(renewed.expiresAt);
    expect(existsSync(join(root, id))).toBe(false);
    expect(logs.records).toContainEqual(
      expect.objectContaining({ event: 'attachment.expired', count: 1 }),
    );
  } finally {
    restored.close();
  }
});

it('checks declared media tracks, ignoring unrelated bytes inside the WebM cluster', async () => {
  const { put } = setup();
  const webm = (track: string) =>
    Buffer.from('\x1a\x45\xdf\xa3\x42\x82\x84webm' + track + '\x1f\x43\xb6\x75V_', 'latin1');
  const upload = (track: string, contentType: string) =>
    put(operationId(), webm(track), { name: 'sample.webm', contentType });
  expect((await upload('\x86\x86A_OPUS', 'audio/webm;codecs=opus')).status).toBe(201);
  expect((await upload('\x86\x85V_VP9', 'audio/webm')).status).toBe(415);
  expect((await upload('\x86\x86A_OPUS', 'video/webm')).status).toBe(415);
  expect((await upload('\x86\x85V_VP9', 'video/webm')).status).toBe(201);
});

it.each(['project', null])(
  'binds the first audio-only message to its creation receipt (%s) and restores scoped range playback',
  async (projectId) => {
    const ctx = setup();
    const {
      service,
      owner,
      put,
      app,
      create,
      send,
      codex,
      store,
      projects,
      directory,
      remove,
      logs,
      root,
    } = ctx;
    const id = operationId();
    expect((await put(id, wav(), { owner: { ...owner, projectId } })).status).toBe(201);
    const other = await create(operationId(), projectId);
    const submit = (tid: string, cid: string) =>
      send('/api/threads/' + tid + '/turns', 'POST', {
        clientOperationId: cid,
        text: '',
        attachmentIds: [id],
      });
    expect((await submit(other, operationId())).status).toBe(404);
    const threadId = await create(owner.creationId, projectId);
    const url = (tid: string) => origin + '/api/threads/' + tid + '/attachments/' + id;
    expect((await app.request(url(threadId))).status).toBe(404);
    const start = vi.spyOn(codex, 'startTurn');
    const clientId = operationId();
    const first = await submit(threadId, clientId);
    expect(first.status).toBe(200);
    expect((await submit(threadId, clientId)).status).toBe(200);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]?.at(-1)).toEqual([
      { kind: 'audio', path: join(root, id, 'media.wav') },
    ]);
    expect((await remove(id, { threadId })).status).toBe(409);
    expect((await app.request(url(other))).status).toBe(404);
    const denied = await app.request(url(other), { method: 'HEAD' });
    expect(denied.status).toBe(404);
    expect(denied.headers.has('X-Covro-Media-Error')).toBe(false);
    expect(await denied.text()).toBe('');
    const download = (tid: string) =>
      app.request(url(tid) + '?download=1', { headers: { Range: 'bytes=1-3' } });
    const deniedDownload = await download(other);
    expect(deniedDownload.status).toBe(404);
    expect(deniedDownload.headers.has('content-disposition')).toBe(false);
    const saved = await download(threadId);
    expect(saved.status).toBe(200);
    expect(saved.headers.get('content-disposition')).toContain(
      encodeURIComponent('secret 私密.wav'),
    );
    expect(Buffer.from(await saved.arrayBuffer())).toEqual(wav());
    const range = await app.request(url(threadId), { headers: { Range: 'bytes=1-3' } });
    expect(range.status).toBe(206);
    expect(range.headers.get('Content-Range')).toBe('bytes 1-3/64');
    expect(await range.text()).toBe('IFF');
    expect(
      (await app.request(url(threadId), { method: 'HEAD' })).headers.get('Content-Length'),
    ).toBe('64');
    expect((await app.request(url(threadId), { headers: { Range: 'bytes=500-' } })).status).toBe(
      416,
    );
    codex.complete(threadId, 'turn-1');
    const history = await service.getThread(threadId);
    expect(history.turns[0]?.items[0]).toMatchObject({
      text: '',
      attachments: [{ id, kind: 'audio', name: 'secret 私密.wav' }],
    });
    expect(store.pendingMessages(threadId)).toEqual([]);
    expect(JSON.stringify(history)).not.toContain('media-attachments-v1');
    expect((await service.exportThread(threadId)).markdown).not.toContain('secret');
    expect(logs.records).toContainEqual(
      expect.objectContaining({
        event: 'attachment.claimed',
        operationId: clientId,
        threadId,
        count: 1,
      }),
    );
    expect(JSON.stringify(logs.records)).not.toMatch(
      /secret|私密|media\.wav|RIFF|media-attachments/,
    );
    service.attachments.sweep(Number.MAX_SAFE_INTEGER);
    await service.shutdown();
    codex.ready = true;
    ctx.service = new GatewayService({
      codex,
      store,
      projects,
      attachmentDirectory: join(directory, 'data'),
      workspacesRoot: join(directory, 'workspaces'),
    });
    const restored = await ctx.service.getThread(threadId);
    expect(restored.turns[0]?.items[0]?.attachments?.[0]?.id).toBe(id);
    const media = await ctx.service.attachments.open(threadId, id);
    await media.file.close();
    await expect(ctx.service.attachments.open(other, id)).rejects.toMatchObject({ status: 404 });
  },
);

it('keeps failed drafts available and locks a lost receipt without resending, including after expiry', async () => {
  const { service, create, codex, put, renew, remove, logs } = setup();
  const threadId = await create();
  const id = operationId();
  const owner = { threadId };
  await put(id, wav(), { owner });
  const input = { clientOperationId: operationId(), text: 'secret question', attachmentIds: [id] };
  const start = vi
    .spyOn(codex, 'startTurn')
    .mockRejectedValueOnce(new AppError('AUDIO_INPUT_UNAVAILABLE', 'unsupported', 409))
    .mockRejectedValueOnce(new CodexError('RESULT_UNKNOWN', 'lost', true));
  await expect(service.startTurn(threadId, input)).rejects.toMatchObject({
    code: 'AUDIO_INPUT_UNAVAILABLE',
  });
  expect((await renew(id, owner)).status).toBe(200);
  const retry = { ...input, clientOperationId: operationId() };
  await expect(service.startTurn(threadId, retry)).rejects.toMatchObject({
    code: 'RESULT_UNKNOWN',
  });
  expect((await service.startTurn(threadId, retry)).status).toBe('unknown');
  expect(start).toHaveBeenCalledTimes(2);
  expect((await remove(id, owner)).status).toBe(409);
  service.attachments.sweep(Number.MAX_SAFE_INTEGER);
  const file = await service.attachments.open(threadId, id);
  await file.file.close();
  expect(logs.records).toContainEqual(
    expect.objectContaining({
      event: 'operation.failed',
      uncertain: true,
      operationId: retry.clientOperationId,
    }),
  );
  expect(JSON.stringify(logs.records)).not.toContain('secret');
});

it('keeps queued uploads independent until dispatch and steers with mixed images and audio', async () => {
  const { service, put, send, create, codex, renew, remove } = setup();
  const threadId = await create();
  const id = operationId(),
    owner = { threadId };
  await put(id, wav(), { owner });
  const text = '/ordinary message';
  const input = { text, images: ['data:image/png;base64,iVBORw0KGgo='], attachmentIds: [id] };
  await service.startTurn(threadId, { clientOperationId: operationId(), text: 'running' });
  await expect(
    service.startTurn(threadId, { ...input, clientOperationId: operationId() }),
  ).rejects.toMatchObject({ code: 'THREAD_BUSY' });
  expect((await renew(id, owner)).status).toBe(200);
  const steer = vi.spyOn(codex, 'steerTurn');
  const clientOperationId = operationId();
  const result = await send('/api/threads/' + threadId + '/steer', 'POST', {
    ...input,
    clientOperationId,
    expectedTurnId: 'turn-1',
  });
  expect(result.status).toBe(200);
  expect(steer).toHaveBeenCalledWith(threadId, 'turn-1', text, input.images, clientOperationId, [
    { kind: 'audio', path: expect.stringContaining(id) },
  ]);
  expect((await service.getThread(threadId)).pendingMessages).toContainEqual(
    expect.objectContaining({
      id: clientOperationId,
      item: expect.objectContaining({
        images: input.images,
        attachments: [expect.objectContaining({ id })],
      }),
    }),
  );
  expect((await remove(id, owner)).status).toBe(409);
});

it('refuses invalid IDs, duplicate or oversized batches, initialization and replaced files before dispatch', async () => {
  const { root, put, create, send, codex } = setup();
  const threadId = await create(),
    owner = { threadId };
  const one = operationId(),
    two = operationId();
  await put(one, wav(MAX_AUDIO_BYTES / 2 + 2), { owner });
  await put(two, wav(MAX_AUDIO_BYTES / 2), { owner });
  const sendBatch = (attachmentIds: string[], patch = {}) =>
    send('/api/threads/' + threadId + '/turns', 'POST', {
      attachmentIds,
      text: 'check',
      clientOperationId: operationId(),
      ...patch,
    });
  for (const ids of [
    [one, one],
    ['/tmp/unsafe.wav'],
    Array.from({ length: 5 }, () => operationId()),
  ])
    expect((await sendBatch(ids)).status).toBe(400);
  expect((await sendBatch([one], { taskKind: 'init' })).status).toBe(400);
  expect((await sendBatch([one, two])).status).toBe(413);
  writeFileSync(join(root, one, 'media.wav'), wav());
  expect((await sendBatch([one])).status).toBe(404);
  expect(codex.starts).toBe(0);
});

it('keeps an expired media failure editable and only replaces it after dispatch', async () => {
  const { service, create, put, codex, send, store } = setup();
  const tid = await create();
  const id = operationId();
  await put(id, wav(), { owner: { threadId: tid } });
  const original = { clientOperationId: operationId(), attachmentIds: [id], text: 'clip' };
  const start = vi
    .spyOn(codex, 'startTurn')
    .mockRejectedValueOnce(new AppError('AUDIO_INPUT_UNAVAILABLE', 'unavailable', 409));
  await expect(service.startTurn(tid, original)).rejects.toMatchObject({ status: 409 });
  service.attachments.sweep(Number.MAX_SAFE_INTEGER);
  const retry = {
    ...original,
    replaceFailedId: original.clientOperationId,
    clientOperationId: operationId(),
  };
  const uri = '/api/threads/' + tid;
  expect((await send(uri + '/turns', 'POST', retry)).status).toBe(404);
  expect(store.pendingMessages(tid)).toMatchObject([
    { id: original.clientOperationId, recovery: 'server' },
  ]);
  const edited = { ...retry, text: 'changed', attachmentIds: [], clientOperationId: operationId() };
  expect((await send(uri + '/turns', 'POST', edited)).status).toBe(200);
  expect((await send(uri + '/turns', 'POST', edited)).status).toBe(200);
  expect(
    (await send(uri + '/failed-messages/' + original.clientOperationId + '/delete', 'POST', {}))
      .status,
  ).toBe(409);
  expect(start).toHaveBeenCalledTimes(2);
});

it('keeps the audio grant on the original session after continuing in a project', async () => {
  const { put, send, create, service, codex } = setup();
  const creationId = operationId();
  const id = operationId();
  expect((await put(id, wav(), { owner: { projectId: null, creationId } })).status).toBe(201);
  const source = await create(creationId, null);
  expect(
    (
      await send('/api/threads/' + source + '/turns', 'POST', {
        clientOperationId: operationId(),
        text: 'audio',
        attachmentIds: [id],
      })
    ).status,
  ).toBe(200);
  codex.complete(source, 'turn-1');
  await service.continueInProject(source, {
    clientOperationId: operationId(),
    targetProjectId: 'project',
  });
  expect((await service.getThread('fork-1')).turns[0]?.items[0]?.attachments).toBeUndefined();
  await expect(service.attachments.open('fork-1', id)).rejects.toMatchObject({ status: 404 });
  const original = await service.attachments.open(source, id);
  await original.file.close();
});

it('deduplicates both creation and the first upload claim when two tabs retry together', async () => {
  const { put, owner, send, codex, logs } = setup();
  const id = operationId();
  expect((await put(id)).status).toBe(201);
  const create = () =>
    send('/api/projects/project/threads', 'POST', {
      clientOperationId: owner.creationId,
      settings: {},
    });
  const creations = await Promise.all([create(), create()]);
  expect(creations.every((response) => response.ok)).toBe(true);
  const replay = await (await create()).json();
  expect(replay).toMatchObject({ status: 'acknowledged', clientOperationId: owner.creationId });
  const { threadId } = replay.result;
  const message = {
    clientOperationId: operationId(),
    attachmentIds: [id],
    text: 'private first prompt',
  };
  const submit = () => send('/api/threads/' + threadId + '/turns', 'POST', message);
  const posts = await Promise.all([submit(), submit()]);
  expect(posts.every((response) => response.ok)).toBe(true);
  expect(await (await submit()).json()).toMatchObject({
    status: 'acknowledged',
    clientOperationId: message.clientOperationId,
  });
  expect(codex.creates).toBe(1);
  expect(codex.starts).toBe(1);
  expect(logs.records.filter((row) => row.event === 'attachment.claimed')).toHaveLength(1);
  expect(JSON.stringify(logs.records)).not.toContain(message.text);
});
