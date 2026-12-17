import { expect, it } from 'vitest';
import { teamCommandSchema, type TeamTask } from '../../src/shared/teams';
import { taskChange, taskDraft } from '../../src/web/teams/board';

const source = { threadId: 'lead', projectId: 'docs' };
const task: TeamTask = {
  id: 'notes',
  version: 6,
  title: 'Release notes',
  status: 'blocked',
  assigneeThreadId: 'writer',
  source,
  nextStep: 'Proofread',
  waiting: { kind: 'user', reason: 'Which cover?', source: { ...source, itemId: 'question' } },
};

it('never infers pickup or completion from assignment or a new next step', () => {
  expect(taskChange('t', undefined, taskDraft())).toBeUndefined();
  const draft = taskDraft(task);
  expect(taskChange('t', task, draft)).toBeUndefined();
  expect(taskChange('t', task, { ...draft, nextStep: 'Review' })).toEqual({
    type: 'updateTask',
    teamId: 't',
    taskId: 'notes',
    expectedVersion: 6,
    nextStep: 'Review',
  });
  for (const assigneeThreadId of [null, 'replacement']) {
    const change = taskChange('t', task, { ...draft, assigneeThreadId, status: 'done' });
    expect(change).toEqual({
      type: 'updateTask',
      teamId: 't',
      taskId: 'notes',
      expectedVersion: 6,
      assigneeThreadId,
    });
    teamCommandSchema.parse({ ...change, requestKey: 'retry' });
  }
});

it('requires a named blocker, keeps explicit question links and only clears a wait on a state change', () => {
  const draft = taskDraft(task);
  expect(taskChange('t', task, { ...draft, kind: 'other', target: ' ' })).toBeUndefined();
  expect(taskChange('t', task, { ...draft, reason: ' ' })).toBeUndefined();
  expect(taskChange('t', task, { ...draft, reason: 'Choose a cover' })).toMatchObject({
    waiting: { ...task.waiting, reason: 'Choose a cover' },
  });
  const other = taskChange('t', task, {
    ...draft,
    kind: 'other',
    target: 'Editor',
    reason: 'Review',
  });
  expect(other).toMatchObject({ waiting: { kind: 'other', target: 'Editor', reason: 'Review' } });
  expect(other).not.toHaveProperty('waiting.source');
  teamCommandSchema.parse({ ...other, requestKey: 'wait' });
  expect(taskChange('t', task, { ...draft, status: 'in_progress' })).toMatchObject({
    status: 'in_progress',
    waiting: null,
  });
});
