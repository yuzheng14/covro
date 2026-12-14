import { expect, it, vi } from 'vitest';
import { checkMediaModel, videoToolAvailable } from '../../src/codex/media-input.js';
import type { McpServerStatus } from '../../src/codex/generated/v2/McpServerStatus.js';
import { taskInput, mapItem } from '../../src/codex/mapping.js';

const tool = (name: string, field: string) => ({
  name: 'video_understanding.' + name,
  _meta: { connector_id: 'connector_openai_video_tool' },
  inputSchema: { type: 'object', properties: { [field]: { type: 'string' } }, required: [field] },
});
const server = {
  name: 'codex_apps',
  httpOrigin: 'https://chatgpt.com',
  runtimeStatus: 'connected',
  tools: { metadata: tool('get_metadata', 'path'), view: tool('video_view', 'source_ref') },
  toolsError: null,
  authStatus: 'bearerToken',
} as unknown as McpServerStatus;
it('requires both verified tools on the same connected server, with a thread-scoped catalog', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ data: [], nextCursor: 'next' })
    .mockResolvedValueOnce({ data: [server], nextCursor: null });
  expect(await videoToolAvailable('t', request)).toBe(true);
  expect(request).toHaveBeenLastCalledWith({
    threadId: 't',
    serverName: 'codex_apps',
    connectorId: 'connector_openai_video_tool',
    detail: 'toolsAndAuthOnly',
    limit: 50,
    cursor: 'next',
  });
  const metadata = tool('get_metadata', 'path');
  const view = tool('video_view', 'source_ref');
  expect(
    await videoToolAvailable('t', async () => ({
      data: [
        {
          ...server,
          authStatus: 'oAuth',
          tools: {
            metadata: { ...metadata, name: 'video_understanding_get_metadata' },
            view: { ...view, name: 'video_understanding_video_view' },
          },
        } as McpServerStatus,
      ],
      nextCursor: null,
    })),
  ).toBe(true);
  for (const patch of [
    { tools: { metadata, view: { ...view, name: 'other.video_view' } } },
    { tools: { metadata: { ...metadata, name: 'video_understanding.get.metadata' }, view } },
    {
      tools: {
        metadata: {
          ...metadata,
          inputSchema: { ...metadata.inputSchema, properties: { path: { type: 'object' } } },
        },
        view,
      },
    },
    { name: 'similar' },
    { httpOrigin: null },
    { httpUrl: 'https://invalid.example' },
    { runtimeStatus: 'starting' },
    { authStatus: 'notLoggedIn' },
    { authStatus: 'unknown' },
    { toolsError: 'unavailable' },
    { tools: { ...server.tools, view: tool('video_view', 'url') } },
    { tools: { ...server.tools, metadata: { ...tool('get_metadata', 'path'), _meta: {} } } },
  ]) {
    expect(
      await videoToolAvailable('t', async () => ({
        data: [{ ...server, ...patch } as McpServerStatus],
        nextCursor: null,
      })),
    ).toBe(false);
  }
  expect(await videoToolAvailable('t', async () => ({ data: [], nextCursor: 'same' }))).toBe(false);
});
it('does not infer audio or vision from a model name and keeps media separate from images', () => {
  expect(() => checkMediaModel(undefined, false)).toThrow();
  expect(() =>
    checkMediaModel(
      { id: 'a', name: 'a', description: '', reasoningEfforts: [], inputModalities: ['audio'] },
      true,
    ),
  ).toThrow();
  expect(
    taskInput(
      '',
      ['data:image/png;base64,AA=='],
      [],
      [
        { kind: 'audio', path: '/example.wav' },
        { kind: 'video', path: '/example.mp4' },
      ],
    ),
  ).toMatchObject([
    { type: 'image' },
    { type: 'localAudio', path: '/example.wav' },
    { type: 'text', text: expect.stringContaining('connector_openai_video_tool') },
  ]);
});

it('hides server video references when rendering the native user message, preserving ordinary text', () => {
  const text = '[Covro video attachment] Please describe what happens.';
  const content = taskInput(
    text,
    [],
    [],
    [
      { kind: 'video', path: '/private/upload.mp4' },
      { kind: 'video', path: '/private/upload.mov' },
    ],
  );
  expect(mapItem({ type: 'userMessage', id: 'native', content, clientId: 'client' }).text).toBe(
    text,
  );
});
