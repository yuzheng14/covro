import { expect, it, vi } from 'vitest';
import { CodexError } from '../../src/codex/transport.js';
import type { ServerMessage, ThreadView } from '../../src/shared/types.js';
import { deferred, operationId, threadView } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

it('renames the caller or one exact peer and shares the confirmed title without changing turns', async () => {
  const { service, codex, call, session, other, records, startSession, store } = await setupManaged(
    { withUnassigned: true },
  );
  const unassigned = await startSession(null);
  const starts = codex.starts;
  const marker = store.activeForThread(other.threadId);
  const overview: ServerMessage[] = [];
  const detail: ServerMessage[] = [];
  service.subscribeOverview((event) => overview.push(event));
  await service.subscribe(other.threadId, undefined, (event) => detail.push(event));
  await codex.renameThread(other.threadId, 'Private coordinator');
  const write = vi.spyOn(codex, 'renameThread');
  const result = await call('rename_session', { name: '  Private coordinator  ' });
  expect(result.structuredContent).toMatchObject({
    name: 'Private coordinator',
    status: 'acknowledged',
    target_thread_id: session.threadId,
    operation_id: expect.any(String),
    request_key: expect.any(String),
  });
  const args = {
    target_thread_id: other.threadId,
    name: 'Private keyboard test',
    request_key: operationId(),
  };
  const receipt = await call('rename_session', args);
  expect(receipt.structuredContent).toMatchObject({ ...args, status: 'acknowledged' });
  expect(await call('rename_session', args)).toEqual(receipt);
  for (const conflict of [{ name: 'Changed' }, { target_thread_id: session.threadId }])
    expect(await call('rename_session', { ...args, ...conflict })).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
    });
  expect((await call('list_sessions')).structuredContent).toMatchObject({
    sessions: [{ thread_id: other.threadId, title: args.name }],
  });
  expect((await service.getThread(session.threadId)).title).toBe('Private coordinator');
  expect(overview).toContainEqual(
    expect.objectContaining({
      kind: 'threadSummary',
      payload: expect.objectContaining({ id: other.threadId, title: args.name }),
    }),
  );
  expect(detail).toContainEqual(
    expect.objectContaining({
      kind: 'threadPatch',
      payload: expect.objectContaining({
        thread: expect.objectContaining({ id: other.threadId, title: args.name }),
      }),
    }),
  );
  expect(await call('rename_session', { name: 'Notes' }, unassigned)).toMatchObject({
    structuredContent: { name: 'Notes', target_thread_id: unassigned.threadId },
  });
  expect(write.mock.calls).toEqual([
    [session.threadId, 'Private coordinator'],
    [other.threadId, args.name],
    [unassigned.threadId, 'Notes'],
  ]);
  expect(store.activeForThread(other.threadId)).toEqual(marker);
  expect(codex).toMatchObject({ starts, interrupts: 0, resumes: 0, steers: 0 });
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'operation.acknowledged',
      kind: 'thread.rename',
      sourceThreadId: session.threadId,
      threadId: other.threadId,
    }),
  );
  expect(JSON.stringify(records)).not.toContain('Private');
});

it('rejects invalid targets, names, ownership, archive state and untrusted calls without falling back', async () => {
  const { call, managed, session, other, codex, directory, service } = await setupManaged();
  const write = vi.spyOn(codex, 'renameThread');
  const name = 'Private name';
  expect(await managed.callTool({ name: 'rename_session', arguments: { name } })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  for (const target_thread_id of ['', '  ', null, false, 'missing'])
    expect(await call('rename_session', { name, target_thread_id })).toMatchObject({
      isError: true,
    });
  for (const invalid of ['', '  ', '\nTitle', 'Line\rbreak', 'foo\x7f', '🚀'.repeat(101)])
    expect(await call('rename_session', { name: invalid })).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'VALIDATION_ERROR' } },
    });
  codex.threads.set('outside', threadView('outside', directory));
  expect(await call('rename_session', { target_thread_id: 'outside', name })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'PROJECT_OWNERSHIP' } },
  });
  codex.complete(other.threadId, other.turnId);
  await service.setThreadArchived(other.threadId, {
    clientOperationId: operationId(),
    archived: true,
  });
  expect(await call('rename_session', { target_thread_id: other.threadId, name })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'THREAD_ARCHIVED' } },
  });
  expect(write).not.toHaveBeenCalled();
  expect(codex.unarchives).toBe(0);
  expect((await service.getThread(session.threadId)).title).not.toBe(name);
});

it('rechecks the active caller after target lookup', async () => {
  const { call, codex, session, other } = await setupManaged();
  const checking = deferred<ThreadView>();
  const read = vi.spyOn(codex, 'readThreadMetadata').mockReturnValueOnce(checking.promise);
  const write = vi.spyOn(codex, 'renameThread');
  const pending = call('rename_session', {
    name: 'Private name',
    target_thread_id: other.threadId,
  });
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith(other.threadId));
  codex.complete(session.threadId, session.turnId);
  checking.resolve(codex.threads.get(other.threadId)!);
  expect(await pending).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(write).not.toHaveBeenCalled();
});

it.each(['disconnect', 'readback'])(
  'shares the Web lock and never repeats an uncertain write after %s',
  async (failure) => {
    const { call, codex, service, other, records } = await setupManaged();
    const args = {
      name: 'Private name',
      target_thread_id: other.threadId,
      request_key: operationId(),
    };
    const original = codex.renameThread.bind(codex);
    const gate = deferred<void>();
    const write = vi.spyOn(codex, 'renameThread').mockImplementation(async (id, name) => {
      await original(id, name);
      await gate.promise;
      if (failure === 'disconnect')
        throw new CodexError('CODEX_TIMEOUT', 'Private disconnect', true);
      vi.spyOn(codex, 'readThreadMetadata').mockRejectedValueOnce(new Error('Private readback'));
    });
    const pending = call('rename_session', args);
    try {
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      expect(await call('rename_session', args)).toMatchObject({
        structuredContent: { status: 'dispatching' },
      });
      await expect(
        service.renameThread(other.threadId, {
          clientOperationId: operationId(),
          name: 'Concurrent',
        }),
      ).rejects.toMatchObject({ code: 'THREAD_BUSY' });
    } finally {
      gate.resolve();
    }
    const unknown = await pending;
    expect(unknown).toMatchObject({
      isError: true,
      structuredContent: { status: 'unknown', error: { code: 'RESULT_UNKNOWN' } },
    });
    expect(unknown.structuredContent).not.toHaveProperty('name');
    expect(await call('rename_session', args)).toEqual(unknown);
    expect(write).toHaveBeenCalledTimes(1);
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'operation.failed',
        kind: 'thread.rename',
        uncertain: true,
      }),
    );
    expect(JSON.stringify(records)).not.toContain('Private');
  },
);
