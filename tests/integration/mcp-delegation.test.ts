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
