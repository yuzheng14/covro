import { expect, it } from 'vitest';
import { teamCommandSchema, type Team, type TeamTask } from '../../src/shared/teams';
import { createsTaskCycle, unmetPrerequisites } from '../../src/shared/team-plan';
import { taskChange, taskDraft } from '../../src/web/teams/board';
import { evidenceLink, taskPlanError, taskRows } from '../../src/web/teams/task-plan';

const task: TeamTask = {
  id: 'app',
  title: 'App',
  version: 3,
  assigneeThreadId: 'writer',
  status: 'assigned',
  source: { threadId: 'dev', projectId: 'api' },
  waiting: null,
  nextStep: '',
};
const edge = { taskId: 'api', milestone: 'merged' } as const;
const proof = { milestone: 'merged', url: 'https://example.org/pr', note: 'Checked' } as const;
const child = { ...task, id: 'api', parentTaskId: 'app', evidence: [proof] };
const peer = { ...task, id: 'docs', dependencies: [edge] };
const team: Team = {
  tasks: [peer, child, task],
  id: 'test',
  version: 1,
  name: 'Test',
  leaderThreadId: 'dev',
  members: [],
  results: [],
};

it('groups descendants even when a snapshot lists children first, and terminates on damaged trees', () => {
  expect(taskRows(team.tasks).map(({ task, depth }) => [task.id, depth])).toEqual([
    ['docs', 0],
    ['app', 0],
    ['api', 1],
  ]);
  expect(taskRows([{ ...task, parentTaskId: 'api' }, child])).toHaveLength(2);
  expect(taskRows([child])[0]?.task).toBe(child);
});

it('validates a replacement across both wait directions, including a not-yet-created subtask', () => {
  expect(createsTaskCycle(team.tasks, 'app', 'api', [])).toBe(true);
  expect(createsTaskCycle(team.tasks, 'api', 'app', [{ ...edge, taskId: 'docs' }])).toBe(true);
  expect(createsTaskCycle(team.tasks, undefined, 'api', [{ ...edge, taskId: 'app' }])).toBe(true);
  expect(createsTaskCycle(team.tasks, 'docs', 'api', [])).toBe(false);
  expect(createsTaskCycle(team.tasks, 'docs', 'app', [edge])).toBe(false);
  expect(createsTaskCycle(team.tasks, 'api', undefined, [{ ...edge, taskId: 'app' }])).toBe(false);
});

it('only accepts matching evidence and never infers publication from completion or a URL', () => {
  const published = { ...edge, milestone: 'published' } as const;
  for (const upstream of [
    undefined,
    { ...child, status: 'cancelled' as const },
    { ...child, status: 'done' as const, evidence: [] },
  ]) {
    expect(unmetPrerequisites(new Map(upstream ? [['api', upstream]] : []), [edge])).toEqual([
      edge,
    ]);
  }
  expect(unmetPrerequisites(new Map([['api', child]]), [edge, published])).toEqual([published]);
  for (const url of [
    'javascript:alert(1)',
    'file:///x',
    '//host',
    'https://user:pw@example.org',
    '',
  ]) {
    expect(evidenceLink(url)).toBeUndefined();
  }
  expect(evidenceLink(proof.url)?.href).toBe(proof.url);
});

it('clears task fields explicitly, sends only changed values, and validates the command schema', () => {
  const fields = {
    parentTaskId: 'app',
    deliverable: 'Guide',
    dependencies: [edge],
    evidence: [proof],
  };
  const draft = {
    ...taskDraft(undefined, 'app'),
    title: 'New',
    deliverable: ' Guide ',
    dependencies: [edge],
    evidence: [proof],
  };
  const create = taskChange('t', undefined, draft);
  expect(create).toMatchObject({ ...fields, type: 'createTask' });
  const original = { ...peer, ...fields };
  expect(taskChange('t', original, taskDraft(original))).toBeUndefined();
  const update = taskChange('t', original, taskDraft(peer));
  expect(update).toMatchObject({
    type: 'updateTask',
    expectedVersion: 3,
    deliverable: null,
    parentTaskId: null,
    evidence: [],
  });
  expect(update).not.toHaveProperty('dependencies');
  for (const command of [create, update])
    teamCommandSchema.parse({ ...command, requestKey: 'test' });
});

it('reports only suggested user choices and preserves the source on a correction', () => {
  const original: TeamTask = {
    ...task,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'Format?', source: task.source, options: ['PDF'] },
  };
  const draft = taskDraft(original);
  expect(taskChange('t', original, draft)).toBeUndefined();
  expect(taskChange('t', original, { ...draft, options: [' Web ', 'PDF'] })).toMatchObject({
    waiting: { ...original.waiting, options: ['Web', 'PDF'] },
  });
  expect(taskChange('t', original, { ...draft, options: [] })).toMatchObject({
    waiting: { kind: 'user' },
  });
  expect(taskChange('t', original, { ...draft, kind: 'other', target: 'Desk' })).not.toHaveProperty(
    'waiting.options',
  );
  expect(taskChange('t', original, { ...draft, options: [' '] })).toBeUndefined();
});

it('prevents invalid progress but leaves unrelated edits available after evidence is withdrawn', () => {
  const blocked = { ...peer, dependencies: [{ ...edge, milestone: 'published' as const }] };
  const draft = taskDraft(blocked);
  expect(taskPlanError(team, blocked, { ...draft, status: 'in_progress' })).toBeTruthy();
  expect(taskPlanError(team, blocked, { ...draft, dependencies: [edge, edge] })).toBeTruthy();
  expect(
    taskPlanError(team, blocked, { ...draft, dependencies: [edge], status: 'in_progress' }),
  ).toBeUndefined();
  expect(
    taskPlanError(
      team,
      { ...blocked, status: 'in_progress' },
      { ...draft, status: 'in_progress', nextStep: 'Review' },
    ),
  ).toBeUndefined();
  for (const flags of [
    { openChildCount: 1 },
    { decisionPending: true },
    { deferredUntil: '2026-12-20' },
  ]) {
    expect(
      taskPlanError(team, { ...task, ...flags }, { ...taskDraft(task), status: 'done' }),
    ).toBeTruthy();
  }
});

it('retains the routing of an existing question when editing options', () => {
  for (const audience of [undefined, 'leader', 'user'] as const) {
    const blocked: TeamTask = {
      ...task,
      status: 'blocked',
      waiting: { kind: 'user', reason: 'Review?', audience },
    };
    expect(
      taskChange('t', blocked, { ...taskDraft(blocked), options: ['Yes', 'No'] }),
    ).toMatchObject({
      waiting: { kind: 'user', audience: audience ?? 'leader', options: ['Yes', 'No'] },
    });
    expect(
      taskChange('t', blocked, { ...taskDraft(blocked), kind: 'other', target: 'Reviewers' }),
    ).not.toHaveProperty('waiting.audience');
  }
});
