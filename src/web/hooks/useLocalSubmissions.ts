import { useLayoutEffect, useState } from 'react';
import type { SavedOperation } from '../lib/operations';
import { z } from 'zod';
import { asyncQuestionId } from '../../shared/async-questions';
import type { PendingUserMessage } from '../../shared/types';

const form = z.object({
  itemId: z.string().min(1),
  sourceTurnId: z.string().min(1),
  choices: z.array(z.number().int().min(-1)),
  questions: z.array(z.object({ title: z.string(), options: z.array(z.string()).nullable() })),
});
export type AnswerForm = z.infer<typeof form>;
export type LocalSubmission = PendingUserMessage & { form?: AnswerForm };

// A reconnect can leave the scope unconfirmed for several renders. Keep the
// masked view stable so it cannot retrigger thread layout effects on each render.
const hiddenSubmissions = Object.freeze<Record<string, LocalSubmission>>({});

const record = z.object({
  id: z.uuid(),
  threadId: z.string().min(1),
  turnId: z.string().min(1).optional(),
  status: z.enum(['failed', 'unknown']),
  createdAt: z.number(),
  form,
  replies: z
    .array(
      z.object({
        questionItemId: z.string(),
        question: z.string(),
        answer: z.string().min(1),
      }),
    )
    .min(1),
});

// Only card submissions can enter this tab's storage. Never restore a request body,
// ordinary message, approval response, or permission to dispatch.
export function readAnswers(raw: string | null): Record<string, LocalSubmission> {
  const entries: Record<string, LocalSubmission> = {};
  if (!raw) return entries;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return entries;
  for (const value of parsed) {
    const saved = record.safeParse(value);
    if (!saved.success) continue;
    const { form, replies, ...fields } = saved.data;
    if (
      !replies.every((reply) =>
        form.questions.some(
          (question, index) =>
            asyncQuestionId(form.itemId, index) === reply.questionItemId &&
            question.title === reply.question,
        ),
      )
    )
      continue;
    entries[fields.id] = {
      ...fields,
      kind: fields.turnId ? 'steer' : 'start',
      recovery: 'local',
      form,
      item: {
        type: 'userMessage',
        id: 'submission:' + fields.id,
        clientId: fields.id,
        questionReplies: replies,
      },
    };
  }
  return entries;
}

export function useLocalSubmissions(
  scope: string | undefined,
  forbidden: boolean,
  track: (update: (previous: SavedOperation[]) => SavedOperation[]) => void,
) {
  const [messages, setMessages] = useState<Record<string, LocalSubmission>>({});
  const [loaded, setLoaded] = useState<string>();
  const [warning, setWarning] = useState(false);
  const key = scope && 'covro.answer-drafts.v1:' + scope;
  useLayoutEffect(() => {
    if (forbidden) {
      setLoaded(undefined);
      setMessages({});
    } else if (key && loaded !== key) {
      let saved: Record<string, LocalSubmission> = {};
      try {
        saved = readAnswers(sessionStorage.getItem(key));
      } catch {
        setWarning(true);
      }
      setMessages((previous) => (loaded ? saved : { ...saved, ...previous }));
      // A different tab can remove a shared operations index entry. A missing
      // receipt still requires a lookup, never a replay or an unlocked form.
      const uncertain = Object.values(saved).filter((m) => m.status === 'unknown');
      if (uncertain.length)
        track((previous) => {
          const missing = uncertain.filter(
            (m) => !previous.some((op) => op.clientOperationId === m.id),
          );
          return missing.length
            ? [
                ...previous,
                ...missing.map((m): SavedOperation => ({
                  clientOperationId: m.id,
                  kind: m.kind === 'start' ? 'send' : 'steer',
                  target: m.threadId,
                  status: 'unknown',
                  createdAt: m.createdAt,
                  questionReply: true,
                })),
              ]
            : previous;
        });
      setLoaded(key);
    }
  }, [key, loaded, forbidden, track]);
  useLayoutEffect(() => {
    if (!key || key !== loaded || forbidden) return;
    const records = Object.values(messages).flatMap(
      ({ id, threadId, turnId, createdAt, status, item, form }) =>
        form && item.questionReplies?.length && status !== 'submitted'
          ? [
              {
                id,
                threadId,
                turnId,
                createdAt,
                form,
                replies: item.questionReplies,
                status: status === 'failed' ? status : 'unknown',
              },
            ]
          : [],
    );
    try {
      if (records.length) sessionStorage.setItem(key, JSON.stringify(records));
      else sessionStorage.removeItem(key);
    } catch {
      if (records.length) setWarning(true);
    }
  }, [key, loaded, forbidden, messages]);
  return {
    localSubmissions: forbidden || (loaded && loaded !== key) ? hiddenSubmissions : messages,
    setLocalSubmissions: setMessages,
    answerStorageWarning: warning,
  };
}
