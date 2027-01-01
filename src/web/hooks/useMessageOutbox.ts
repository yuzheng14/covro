import { scopeApi, UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import type { Operation, ThreadView, PendingUserMessage } from '../../shared/types';
import type { ConversationDrafts, DraftSubmission } from '../lib/conversation-drafts';
import { renewMedia } from '../lib/media-attachments';
import { type RefObject, useLayoutEffect, useReducer, useRef, useState } from 'react';
import {
  MessageOutbox,
  intent,
  nextAttempt,
  outgoing,
  type MessageBody,
  type Outgoing,
} from '../lib/message-outbox';
import type { SavedOperation } from '../lib/operations';

export function useMessageOutbox(
  scope: string | undefined,
  forbidden: boolean,
  track: (update: (previous: SavedOperation[]) => SavedOperation[]) => void,
) {
  const [revision, changed] = useReducer((n) => n + 1, 0);
  const [storageWarning, warn] = useReducer(() => true, false);
  const box = useRef(new MessageOutbox(undefined, changed, warn));
  const [posting] = useState(() => new Set<string>());
  useLayoutEffect(() => {
    if (forbidden || (scope && scope !== box.current.scope)) {
      if (!forbidden && scope && !box.current.scope) {
        // Late identity confirmation must not discard a submission made in memory.
        box.current.bind(scope);
      } else {
        box.current = new MessageOutbox(forbidden ? undefined : scope, changed, warn);
        posting.clear();
        track((previous) => previous.filter((entry) => !entry.browserMessage));
        changed();
      }
      box.current.load();
    }
    const current = box.current;
    window.addEventListener('storage', current.listen);
    return () => window.removeEventListener('storage', current.listen);
  }, [scope, forbidden, track, posting]);
  useLayoutEffect(() => {
    track((previous) => syncMessageOperations(previous, box.current.all()));
  }, [revision, track]);
  return { box, revision, posting, storageWarning };
}

/** Hydrate identities only. Losing another tab's operation index cannot turn
 * a gateway-owned request back into an unconfirmed local send. */
export function syncMessageOperations(previous: SavedOperation[], entries: Outgoing[]) {
  const pending = new Map(
    entries
      .filter((e) => e.phase === 'missing' || e.phase === 'gateway')
      .map((e) => [intent(e).id, e]),
  );
  const kept = previous.filter(
    (entry) =>
      !entry.browserMessage ||
      entry.operation ||
      entry.executionKnown ||
      entry.status === 'accepted' ||
      pending.has(entry.clientOperationId),
  );
  for (const [id, entry] of pending) {
    const { kind, target } = intent(entry);
    const index = kept.findIndex((op) => op.clientOperationId === id);
    const existing = kept[index];
    const gatewayOwned = entry.phase === 'gateway';
    if (!existing) {
      kept.push({
        clientOperationId: id,
        kind,
        target,
        status: 'unknown',
        createdAt: entry.createdAt,
        browserMessage: true,
        gatewayOwned,
      });
    } else if (
      existing.kind === kind &&
      existing.target === target &&
      !existing.operation &&
      !existing.questionReply &&
      (!existing.browserMessage || (gatewayOwned && !existing.gatewayOwned))
    ) {
      kept[index] = {
        ...existing,
        browserMessage: true,
        gatewayOwned: gatewayOwned || existing.gatewayOwned,
      };
    }
  }
  return kept.length === previous.length && kept.every((entry, index) => previous[index] === entry)
    ? previous
    : kept;
}

interface SenderContext {
  box: RefObject<MessageOutbox>;
  projectRef: RefObject<string>;
  selectedRef: RefObject<string | undefined>;
  selectedThreadRef: RefObject<ThreadView | undefined>;
  conversationDrafts: RefObject<ConversationDrafts>;
  firstMessagesRef: RefObject<Set<string>>;
  setFirstMessages: (projects: string[]) => void;
  report: (error: unknown) => void;
  run: (
    kind: string,
    target: string,
    path: string,
    body: object,
    draft: DraftSubmission | undefined,
    options: {
      message: { entry: Outgoing; previous?: Outgoing; handoff?: () => void };
    },
  ) => Promise<Operation | undefined>;
}

/** Only an explicit send action can advance both steps. Receipt recovery can
 * bind a thread to a staged message but has no way to issue another POST. */
export function messageSender({
  run,
  box,
  projectRef,
  selectedRef,
  selectedThreadRef,
  conversationDrafts,
  firstMessagesRef,
  setFirstMessages,
  report,
}: SenderContext) {
  async function postToThread(entry: Outgoing, previous?: Outgoing, handoff?: () => void) {
    const { kind, target } = intent(entry);
    const operation = await run(
      kind,
      target,
      `/api/threads/${encodeURIComponent(target)}/${kind === 'steer' ? 'steer' : 'turns'}`,
      entry.body,
      undefined,
      { message: { entry, previous, handoff } },
    );
    return operation?.status === 'acknowledged';
  }
  return async (
    body: MessageBody,
    attachments?: import('../../shared/attachments').MediaAttachment[],
    recovery?: PendingUserMessage,
    edited = false,
    handoff?: () => void,
  ) => {
    const project = projectRef.current;
    const outbox = box.current;
    const threadId = selectedRef.current;
    const previous = recovery?.recovery === 'local' ? outbox.get(recovery.id) : undefined;
    if (
      recovery?.recovery === 'local' &&
      (!previous ||
        previous.project !== project ||
        previous.threadId !== threadId ||
        previous.phase === 'gateway' ||
        !outbox.current(previous))
    )
      return false;
    const key = conversationDrafts.current.key(project, threadId);
    const redirected =
      previous?.phase === 'rejected' && previous.body.expectedTurnId !== body.expectedTurnId;
    const entry = previous
      ? nextAttempt(
          previous,
          edited || redirected
            ? {
                body: {
                  ...body,
                  ...(!previous.threadId ? { settings: previous.body.settings } : {}),
                  replaceFailedId: previous.body.replaceFailedId,
                  replaceInterrupted: previous.body.replaceInterrupted,
                },
                attachments,
              }
            : undefined,
        )
      : outgoing(
          project,
          body,
          attachments,
          threadId,
          threadId ? undefined : conversationDrafts.current.creationId(key),
        );
    if (!previous || edited || previous.phase === 'rejected')
      entry.afterTurnId = selectedThreadRef.current?.turns.at(-1)?.id ?? null;
    if (redirected && !edited && previous) entry.id = previous.retryId;
    if (entry.threadId) return postToThread(entry, previous, handoff);
    if (firstMessagesRef.current.has(project)) return false;
    firstMessagesRef.current.add(project);
    setFirstMessages([...firstMessagesRef.current]);
    try {
      if (
        previous?.creationId &&
        previous.creationId !== entry.creationId &&
        entry.attachments?.length
      ) {
        const projectId = project === UNASSIGNED_SCOPE ? null : project;
        try {
          entry.attachments = await Promise.all(
            entry.attachments.map((a) =>
              renewMedia(
                { id: a.id, owner: { creationId: previous.creationId!, projectId } },
                { creationId: entry.creationId!, projectId },
                AbortSignal.timeout(10000),
              ),
            ),
          );
        } catch (error) {
          report(error);
          return false;
        }
        if (box.current !== outbox || !outbox.current(previous)) return false;
      }
      const settings = entry.body.settings ?? {};
      const created = await run(
        'create',
        project,
        `${scopeApi(project)}/threads`,
        { settings },
        previous
          ? undefined
          : { kind: 'create', key, projectId: project, settings, creationId: entry.creationId },
        { message: { entry, previous, handoff } },
      );
      if (outbox !== box.current) return false;
      const ready = outbox.get(entry.id);
      if (!ready?.threadId || ready.phase !== 'ready' || created?.status !== 'acknowledged')
        return false;
      return await postToThread(nextAttempt(ready), ready);
    } finally {
      firstMessagesRef.current.delete(project);
      setFirstMessages([...firstMessagesRef.current]);
    }
  };
}
