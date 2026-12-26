import { useLayoutEffect, useRef, useState } from 'react';
import { asyncQuestionId } from '../../shared/async-questions';
import {
  canTrackQuestions,
  questionAnswer,
  type QuestionLocation,
} from '../../shared/pending-questions';
import type { AsyncQuestionReply, PendingUserMessage, ThreadView } from '../../shared/types';
import { isActive } from '../components/Status';
import { api, HttpError, workspaceReadTimeout } from '../lib/api';
import type { QuestionSkips } from './useQuestionSkips';
import type { LocalSubmission } from './useLocalSubmissions';

export interface AnswerReview {
  id: string;
  itemId: string;
  sourceTurnId: string;
  replies: AsyncQuestionReply[];
  choices?: number[];
  target?: string;
  latest?: string;
  changed: boolean;
}
export type AnswerProblem =
  'answer_unavailable' | 'answer_check_failed' | 'answer_receipt_pending' | 'answer_target_changed';

function sourceId(reply: AsyncQuestionReply) {
  try {
    const [kind, id, index] = JSON.parse(reply.questionItemId);
    if (
      kind === 'request_user_input_async' &&
      typeof id === 'string' &&
      Number.isInteger(index) &&
      index >= 0 &&
      asyncQuestionId(id, index) === reply.questionItemId
    )
      return id;
  } catch {
    // Legacy IDs do not identify a unique question.
  }
}

// Only use visible evidence to *narrow* recovery. Absence of a local answer
// never authorizes sending or replaces the native read on click.
function knownProblem(
  thread: ThreadView,
  failure: PendingUserMessage,
  skips?: QuestionSkips,
): AnswerProblem | undefined {
  for (const reply of failure.item.questionReplies ?? []) {
    const itemId = sourceId(reply);
    const id = reply.questionItemId;
    const state = thread.questionTracking?.[id]?.status;
    const skip = skips?.get(id)?.status;
    if (!itemId || state === 'dismissed' || skip === 'answered' || skip === 'skipped')
      return 'answer_unavailable';
    for (const turn of thread.turns) {
      if (!canTrackQuestions(turn.status) && turn.items.some((item) => item.id === itemId))
        return 'answer_unavailable';
      if (
        turn.items.some(
          (item) =>
            item.questionReplies &&
            questionAnswer(item.questionReplies, id, itemId, reply.question) !== undefined,
        )
      )
        return 'answer_unavailable';
    }
    if (state || skip === 'skipping' || skip === 'unknown') return 'answer_receipt_pending';
  }
}

export function useAnswerRecovery(
  thread: ThreadView | undefined,
  disabled: boolean,
  skips: QuestionSkips | undefined,
  refresh: (id: string) => Promise<void>,
  locate: (result: { threadId: string; location: QuestionLocation }) => void,
) {
  const [review, setReview] = useState<AnswerReview>();
  const current = useRef({ thread, disabled, skips });
  const read = useRef<AbortController>(undefined);
  useLayoutEffect(() => {
    current.current = { thread, disabled, skips };
  });
  useLayoutEffect(() => {
    setReview(undefined);
    return () => read.current?.abort();
  }, [thread?.id]);

  async function recover(failure: LocalSubmission): Promise<AnswerProblem | undefined> {
    const replies = failure.item.questionReplies;
    const first = replies?.[0];
    const itemId = first && sourceId(first);
    if (disabled) return 'answer_check_failed';
    if (
      !thread ||
      !itemId ||
      !first ||
      !replies ||
      failure.threadId !== thread.id ||
      failure.status !== 'failed' ||
      failure.item.sessionMessage ||
      failure.item.attachments?.length ||
      failure.item.images?.length ||
      failure.item.submittedFileInput ||
      failure.item.submittedSkills?.length ||
      replies.some((reply) => sourceId(reply) !== itemId)
    )
      return 'answer_unavailable';
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]);
    const sourceTurnId =
      failure.form?.sourceTurnId ??
      thread.turns.find((turn) => turn.items.some((item) => item.id === itemId))?.id;
    try {
      const location = await api.locateQuestion(
        thread.id,
        {
          id: first.questionItemId,
          turnId: sourceTurnId,
          summary: first.question,
          target: { kind: 'question', id: itemId },
        },
        signal,
        true,
      );
      signal.throwIfAborted();
      const { turn, verified } = location;
      const questions = turn?.items.find(
        (item) => item.type === 'agentMessage' && item.id === itemId,
      )?.questions;
      const live = current.current.thread;
      if (
        !verified ||
        !turn ||
        !questions ||
        !live ||
        live.id !== thread.id ||
        live.projectId !== thread.projectId ||
        turn.threadId !== thread.id ||
        (sourceTurnId && sourceTurnId !== turn.id) ||
        (failure.form && JSON.stringify(failure.form.questions) !== JSON.stringify(questions))
      )
        return 'answer_unavailable';
      if (
        current.current.disabled ||
        !live.pendingMessages?.some((m) => m.id === failure.id && m.status === 'failed')
      )
        return 'answer_check_failed';
      const problem = knownProblem(live, failure, current.current.skips);
      if (problem) return problem;
      if (
        verified.activeTurnId !== live.turns.findLast((t) => isActive(t.status))?.id ||
        verified.latestTurnId !== live.turns.at(-1)?.id
      )
        return 'answer_target_changed';
      for (const reply of replies) {
        const id = reply.questionItemId;
        const index = questions.findIndex((_, i) => asyncQuestionId(itemId, i) === id);
        const state = verified.tracking[id];
        if (
          questions[index]?.title !== reply.question ||
          state?.status === 'dismissed' ||
          questionAnswer(location.replies ?? [], id, itemId, reply.question) !== undefined
        )
          return 'answer_unavailable';
        if (state) return 'answer_receipt_pending';
      }
      locate({ threadId: thread.id, location });
      setReview({
        id: failure.id,
        itemId,
        sourceTurnId: turn.id,
        replies,
        choices: failure.form?.choices,
        target: verified.activeTurnId,
        latest: verified.latestTurnId,
        changed: failure.turnId !== verified.activeTurnId,
      });
    } catch (problem) {
      if (problem instanceof HttpError) {
        if (problem.problem.code === 'QUESTION_EXPIRED') return 'answer_unavailable';
        if (problem.problem.code === 'TURN_CONFLICT') return 'answer_target_changed';
      }
      return 'answer_check_failed';
    } finally {
      if (!controller.signal.aborted) void refresh(thread.id);
    }
  }
  return {
    review:
      review && thread?.pendingMessages?.some((m) => m.id === review.id && m.status === 'failed')
        ? review
        : undefined,
    recover,
    problem: (failure: PendingUserMessage) => thread && knownProblem(thread, failure, skips),
  };
}
