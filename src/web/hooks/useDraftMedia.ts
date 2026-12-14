import { useEffect, useRef, type RefObject } from 'react';
import type { AttachmentOwner } from '../../shared/attachments';
import { message } from '../i18n';
import { HttpError } from '../lib/api';
import { errorMessage } from '../lib/error-message';
import { discardMedia, renewMedia, uploadMedia, type DraftMedia } from '../lib/media-attachments';
import type { MessageDraft } from '../lib/image-paste';

export function useDraftMedia(
  drafts: RefObject<Record<string, MessageDraft>>,
  update: (key: string, change: (draft: MessageDraft) => MessageDraft) => void,
  key: string,
  owner: AttachmentOwner,
  locked: boolean,
) {
  const jobs = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const pending = jobs.current;
    return () => {
      for (const request of pending.values()) request.abort();
    };
  }, []);

  function change(key: string, id: string, patch: Partial<DraftMedia>) {
    update(key, (draft) => ({
      ...draft,
      media: draft.media?.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  }
  async function transfer(key: string, item: DraftMedia, target: AttachmentOwner, retry = false) {
    if (jobs.current.has(item.id)) return;
    const controller = new AbortController();
    jobs.current.set(item.id, controller);
    const signal = controller.signal;
    const patch = (fields: Partial<DraftMedia>) => {
      if (!signal.aborted) change(key, item.id, fields);
    };
    try {
      if (item.state !== 'uploading') {
        patch({ state: 'checking', error: undefined });
        try {
          const receipt = await renewMedia(
            item,
            target,
            AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
          );
          patch({ state: 'ready', receipt, owner: target });
          return;
        } catch (error) {
          // Retry bytes only on explicit intent after the server found no reusable upload.
          if (!retry || !(error instanceof HttpError) || signal.aborted) throw error;
          const code = error.problem.code;
          // An HTTP rejection before thread.create is recorded cannot be rebound.
          // The old upload must still be unclaimed and removable before replacing it.
          const rejectedCreation = code === 'ATTACHMENT_IN_USE' && needsRebind(item);
          if (rejectedCreation) {
            if (!(await discardMedia(item.id, item.owner)) || signal.aborted) throw error;
          } else if (!['ATTACHMENT_NOT_FOUND', 'ATTACHMENT_EXPIRED'].includes(code)) throw error;
          if (rejectedCreation || code === 'ATTACHMENT_EXPIRED') {
            const replacement = {
              ...item,
              id: crypto.randomUUID(),
              state: 'uploading' as const,
              owner: target,
              progress: 0,
              receipt: undefined,
              error: undefined,
            };
            patch(replacement);
            return void transfer(key, replacement, target);
          }
        }
      }
      patch({ state: 'uploading', owner: target, progress: 0, error: undefined });
      const receipt = await uploadMedia({ ...item, owner: target }, signal, (progress) =>
        patch({ progress }),
      );
      patch({ state: 'ready', receipt });
    } catch (error) {
      patch({
        state: 'failed',
        error:
          error instanceof HttpError
            ? errorMessage(error.problem)
            : message('errors:ATTACHMENT_INTERRUPTED'),
      });
    } finally {
      jobs.current.delete(item.id);
    }
  }

  function remove(item: DraftMedia) {
    jobs.current.get(item.id)?.abort();
    update(key, (draft) => ({
      ...draft,
      media: draft.media?.filter((entry) => entry.id !== item.id),
    }));
    void discardMedia(item.id, item.owner)
      .catch(() => false)
      .then((removed) => {
        if (!removed)
          update(key, (draft) => ({ ...draft, error: message('composer:cleanup_pending') }));
      });
  }

  // A failed creation rotates only the creation key, not the draft. Bind before enabling send.
  function needsRebind(item: DraftMedia) {
    return (
      'creationId' in owner &&
      'creationId' in item.owner &&
      owner.creationId !== item.owner.creationId
    );
  }
  useEffect(() => {
    if (locked) return;
    for (const item of drafts.current[key]?.media ?? []) {
      if (item.state === 'ready' && needsRebind(item)) void transfer(key, item, owner);
    }
  });
  useEffect(() => {
    const refresh = () => {
      for (const [draftKey, draft] of Object.entries(drafts.current)) {
        if (draftKey === key && locked) continue;
        for (const item of draft.media ?? []) {
          if (
            item.state === 'ready' &&
            item.receipt &&
            item.receipt.expiresAt - Date.now() < 60 * 60_000
          )
            void transfer(draftKey, item, draftKey === key ? owner : item.owner);
        }
      }
    };
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [key, locked, JSON.stringify(owner)]);

  return {
    remove,
    start: (item: DraftMedia) => void transfer(key, item, owner),
    retry: (item: DraftMedia) => void transfer(key, item, owner, true),
    ready: (item: DraftMedia) => item.state === 'ready' && !!item.receipt && !needsRebind(item),
  };
}
