import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { asyncQuestionId } from '../../src/shared/async-questions';
import { readAnswers } from '../../src/web/hooks/useLocalSubmissions';

const draft = {
  id: randomUUID(),
  threadId: 'thread',
  turnId: 'turn',
  createdAt: 1,
  status: 'unknown',
  form: {
    itemId: 'item',
    sourceTurnId: 'source',
    choices: [-1],
    questions: [{ title: 'Theme?', options: ['Light', 'Dark'] }],
  },
  replies: [{ questionItemId: asyncQuestionId('item', 0), question: 'Theme?', answer: 'Light' }],
};

it('restores only correlated async answers and retains the selected input mode and uncertainty', () => {
  const values = [
    {
      ...draft,
      body: { text: 'not a request' },
      recovery: 'server',
      replaceFailedId: randomUUID(),
    },
    { ...draft, id: randomUUID(), status: 'submitted' },
    { ...draft, id: randomUUID(), replies: [{ ...draft.replies[0], questionItemId: 'approval' }] },
    { ...draft, id: randomUUID(), replies: [{ ...draft.replies[0], question: 'Other question' }] },
    { ...draft, id: randomUUID(), form: { ...draft.form, itemId: 'other' } },
    { actionId: 'action', resolution: { answers: { secret: ['answer'] } } },
  ];
  const restored = readAnswers(JSON.stringify(values));
  expect(Object.keys(restored)).toEqual([draft.id]);
  expect(restored[draft.id]).toEqual({
    id: draft.id,
    threadId: 'thread',
    turnId: 'turn',
    status: 'unknown',
    kind: 'steer',
    createdAt: 1,
    recovery: 'local',
    form: draft.form,
    item: {
      type: 'userMessage',
      clientId: draft.id,
      id: 'submission:' + draft.id,
      questionReplies: draft.replies,
    },
  });
});
