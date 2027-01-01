import { afterEach, expect, it, vi } from 'vitest';
import type { Operation } from '../../src/shared/types';
import { messageSender } from '../../src/web/hooks/useMessageOutbox';
import { HttpError } from '../../src/web/lib/api';
import { ConversationDrafts } from '../../src/web/lib/conversation-drafts';
import * as media from '../../src/web/lib/media-attachments';
import {
  bubble,
  intent,
  matchesReceipt,
  MessageOutbox,
  outgoing,
  type Outgoing,
} from '../../src/web/lib/message-outbox';

afterEach(() => {
  vi.restoreAllMocks();
});

const upload = {
  id: crypto.randomUUID(),
  name: 'meeting.wav',
  size: 64,
  contentType: 'audio/wav',
  kind: 'audio' as const,
  expiresAt: 1,
};
const body = { text: 'draft A', attachmentIds: [upload.id] };
const first = () => outgoing('project', body, [upload], undefined, crypto.randomUUID());
const ack = (entry: Outgoing, threadId = 'created'): Operation => ({
  clientOperationId: intent(entry).id,
  kind: intent(entry).operation,
  target: intent(entry).target,
  status: 'acknowledged',
  result: { threadId: entry.threadId ?? threadId },
  createdAt: 1,
  updatedAt: 2,
});

function setup(entry: Outgoing, returnedThread = 'created') {
  const outbox = new MessageOutbox(
    undefined,
    () => {},
    () => {},
  );
  outbox.put(entry);
  const selectedRef = { current: entry.threadId };
  const sent: Outgoing[] = [];
  const report = vi.fn();
  const drafts = new ConversationDrafts();
  const send = messageSender({
    box: { current: outbox },
    projectRef: { current: entry.project },
    selectedRef,
    selectedThreadRef: { current: undefined },
    conversationDrafts: { current: drafts },
    firstMessagesRef: { current: new Set() },
    setFirstMessages: vi.fn(),
    report,
    run: async (_kind, _target, _path, _body, draft, { message }) => {
      expect(draft).toBeUndefined();
      if (!outbox.put(message.entry, message.previous)) return;
      sent.push(message.entry);
      outbox.receive(ack(message.entry));
      return ack(message.entry, returnedThread);
    },
  });
  return { send, outbox, sent, report, selectedRef, drafts };
}

it('binds a replayed creation to just its own thread and sends the original first message once', async () => {
  const entry = first();
  const renew = vi.spyOn(media, 'renewMedia');
  const { sent, send, drafts } = setup(entry);
  const draftB = drafts.creationId(drafts.key('project'));
  expect(await send({ text: 'draft B' }, undefined, bubble(entry))).toBe(true);
  expect(sent.map(intent)).toEqual([
    { id: entry.creationId, kind: 'create', target: 'project', operation: 'thread.create' },
    { id: entry.id, kind: 'send', target: 'created', operation: 'turn.start' },
  ]);
  expect(sent[1]?.body).toEqual(body);
  expect(drafts.creationId(drafts.key('project'))).toBe(draftB);
  expect(renew).not.toHaveBeenCalled();
});

it('does not run the first turn on a missing or conflicting creation destination', async () => {
  const entry = first();
  for (const result of [undefined, {}, { threadId: 42 }, { threadId: '' }])
    expect(matchesReceipt(entry, { ...ack(entry), result })).toBe(false);
  const { send, sent, outbox } = setup(entry, 'different');
  expect(await send(body, [upload], bubble(entry))).toBe(false);
  expect(sent).toHaveLength(1);
  expect(outbox.get(entry.id)).toMatchObject({ threadId: 'created', phase: 'ready' });
});

it('preserves the original target on an unknown steer even after upload expiry or turn change', async () => {
  const entry = outgoing('project', { ...body, expectedTurnId: 'old' }, [upload], 'thread');
  const renew = vi.spyOn(media, 'renewMedia');
  const { send, sent } = setup(entry);
  expect(matchesReceipt(entry, { ...ack(entry), result: { turnId: 'new' } })).toBe(false);
  expect(matchesReceipt(entry, { ...ack(entry), result: { threadId: 'other' } })).toBe(false);
  expect(await send({ ...body, expectedTurnId: 'new' }, [upload], bubble(entry))).toBe(true);
  expect(sent).toEqual([entry]);
  expect(renew).not.toHaveBeenCalled();
});

it('sends a staged first message to a newly confirmed active turn without another creation', async () => {
  const entry = { ...first(), threadId: 'created', phase: 'ready' as const };
  const renewed = { ...upload, expiresAt: Date.now() + 60_000 };
  const renew = vi.spyOn(media, 'renewMedia').mockResolvedValue(renewed);
  const { send, sent } = setup(entry);
  expect(await send({ ...body, expectedTurnId: 'new' }, [upload], bubble(entry))).toBe(true);
  expect(renew).toHaveBeenCalledWith(
    { id: upload.id, owner: { threadId: 'created' } },
    { threadId: 'created' },
    expect.any(AbortSignal),
  );
  expect(sent.map(intent)).toEqual([
    { id: entry.id, kind: 'steer', target: 'created', operation: 'turn.steer' },
  ]);
  expect(sent[0]).toMatchObject({ body: { expectedTurnId: 'new' }, attachments: [renewed] });
});

it('leaves a rejected first draft editable on expiry and sends only the edited text after removal', async () => {
  const entry = { ...first(), phase: 'rejected' as const };
  const expired = new HttpError(410, { code: 'ATTACHMENT_EXPIRED', message: '' });
  const renew = vi.spyOn(media, 'renewMedia').mockRejectedValue(expired);
  const { sent, send, report, outbox } = setup(entry);
  expect(await send(body, [upload], bubble(entry))).toBe(false);
  expect(sent).toHaveLength(0);
  expect(outbox.get(entry.id)).toEqual(entry);
  expect(report).toHaveBeenCalledWith(expired);
  expect(renew).toHaveBeenCalledWith(
    { id: upload.id, owner: { projectId: 'project', creationId: entry.creationId } },
    { projectId: 'project', creationId: entry.retryId },
    expect.any(AbortSignal),
  );
  expect(await send({ text: 'edited', attachmentIds: [] }, [], bubble(entry), true)).toBe(true);
  expect(sent[0]?.creationId).toBe(entry.retryId);
  expect(sent[1]?.id).not.toBe(entry.id);
  expect(sent[1]?.body).toMatchObject({ text: 'edited', attachmentIds: [] });
  expect(renew).toHaveBeenCalledOnce();
});

it.each(['switched', 'removed', 'mismatched upload'])(
  'cancels stale retry after renewal: %s',
  async (reason) => {
    const entry = { ...first(), threadId: 'created', phase: 'rejected' as const };
    const { send, sent, outbox, selectedRef } = setup(entry);
    vi.spyOn(media, 'renewMedia').mockImplementation(async () => {
      if (reason === 'switched') selectedRef.current = 'other';
      if (reason === 'removed') outbox.remove(entry.id);
      return { ...upload, id: reason === 'mismatched upload' ? crypto.randomUUID() : upload.id };
    });
    expect(await send(body, [upload], bubble(entry))).toBe(false);
    expect(sent).toHaveLength(0);
  },
);
