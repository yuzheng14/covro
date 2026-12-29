import { delegationsFor } from '../../src/server/delegations.js';
import { expect, it } from 'vitest';
import { operationId } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

it('exposes channel and receipt guidance through initialization and discovery for each connection', async () => {
  const { client, managed } = await setupManaged();
  for (const connection of [client, managed]) {
    const guidance = connection.getInstructions();
    for (const phrase of [
      'list_projects then call create_session',
      'native subagents when requested',
      'Parallel work alone specifies no channel',
      'Do not delegate by default',
      'overlapping execution',
      'original request_key',
    ])
      expect(guidance).toContain(phrase);
    const { tools } = await connection.listTools();
    expect(tools.find(({ name }) => name === 'create_session')?.description).toContain(
      'URL or thread_id',
    );
    if (connection === client) {
      expect(JSON.stringify([guidance, tools])).not.toMatch(
        /list_sessions|send_session_message|notify_user/,
      );
    } else {
      expect(guidance).toContain('list_sessions if needed, then send_session_message');
      expect(tools.find(({ name }) => name === 'send_session_message')?.description).toContain(
        'queued nor delivered',
      );
    }
  }
});

it('returns two navigable peer receipts and contacts only the named peer on follow-up', async () => {
  const { managed, call, codex } = await setupManaged();
  const before = codex.creates;
  const projects = await managed.callTool({ name: 'list_projects', arguments: {} });
  expect(projects.structuredContent).toMatchObject({
    projects: [{ project_id: 'project', available: true }],
  });
  const ids: string[] = [];
  for (const prompt of ['Review API', 'Review client']) {
    const create = {
      name: 'create_session',
      arguments: { project_id: 'project', prompt, request_key: operationId() },
    };
    const reply = await managed.callTool(create);
    expect(reply.structuredContent).toMatchObject({
      status: 'acknowledged',
      stage: 'submitted',
      turn_id: expect.any(String),
    });
    const { url, thread_id } = reply.structuredContent as { url: string; thread_id: string };
    expect(decodeURIComponent(new URL(url).hash)).toContain(thread_id);
    ids.push(thread_id);
    expect(await managed.callTool(create)).toEqual(reply);
  }
  expect(new Set(ids).size).toBe(2);
  const send = {
    target_thread_id: ids[0]!,
    message: 'Include failure cases',
    request_key: operationId(),
  };
  const sent = await call('send_session_message', send);
  expect(sent.structuredContent).toMatchObject({ target_thread_id: ids[0], status: 'queued' });
  expect(await call('send_session_message', send)).toEqual(sent);
  expect(codex.steers).toBe(1);
  expect(codex.creates - before).toBe(2);
});

it('binds plain create_session to the observed caller, without treating its prompt as user consent', async () => {
  const { call, client, service, session, other, store, codex, records } = await setupManaged();
  const args = { project_id: 'project', prompt: 'Private phase one', request_key: operationId() };
  const reply = await call('create_session', args);
  const { thread_id: id } = reply.structuredContent as { thread_id: string };
  expect(reply.structuredContent).toMatchObject({ status: 'acknowledged' });
  expect(await call('create_session', args)).toEqual(reply);
  expect((await call('create_session', args, other)).isError).toBe(true);
  expect(delegationsFor(store, session.threadId)).toMatchObject([
    { id: args.request_key, threadId: id, sourceTurnId: session.turnId },
  ]);
  expect(delegationsFor(store, other.threadId)).toEqual([]);
  expect(codex.threads.get(id)?.turns[0]?.items[0]?.text).toContain('Agent message');
  expect(service.getOperation(args.request_key).result).not.toHaveProperty('delegation');
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'delegation.created',
      sourceThreadId: session.threadId,
      threadId: id,
    }),
  );
  expect(JSON.stringify(records)).not.toContain(args.prompt);

  // The public two-tool listener accepts legacy calls, but never attests their metadata.
  await client.callTool({
    name: 'create_session',
    arguments: { ...args, request_key: operationId() },
    _meta: { threadId: session.threadId, callId: operationId() },
  });
  expect(delegationsFor(store, session.threadId)).toHaveLength(1);
});
