import { expect, it } from 'vitest';
import { isUserWaiting, teamCommandSchema } from '../../src/shared/teams.js';

const publish = {
  type: 'publishResult',
  requestKey: 'publish-1',
  teamId: 'release',
  taskId: 'review',
  title: 'Review',
  summary: 'Ready',
  expectedTaskVersion: 1,
};

it('keeps caller identity, role and server-generated fields out of commands', () => {
  const source = { threadId: 'one', projectId: null };
  expect(teamCommandSchema.parse({ ...publish, source })).toEqual({ ...publish, source });
  for (const extra of [
    { actor: { kind: 'user' } },
    { role: 'leader' },
    { audience: 'public' },
    { source: { ...source, available: true } },
    { source: { threadId: 'one' } },
    { readVersion: 1 },
    { fileUnavailable: true },
    { summary: ' ' },
    { url: 'javascript:alert(1)' },
    { url: 'https://name:password@example.org' },
    { requestKey: '' },
    { requestKey: 'key\0other' },
    { teamId: 'team\0other' },
    { expectedTaskVersion: 0 },
    { resultId: 'one' },
    { expectedVersion: 2 },
  ])
    expect(teamCommandSchema.safeParse({ ...publish, ...extra }).success).toBe(false);
});

it('requires a real patch, a complete wait and distinct member identities', () => {
  const base = { requestKey: 'a', teamId: 'one', expectedVersion: 2 };
  const patch = { ...base, type: 'updateTask', taskId: 'task' };
  const team = { ...base, type: 'updateTeam', name: 'Release', leaderThreadId: 'one' };
  for (const invalid of [
    patch,
    { ...patch, waiting: { kind: 'other', reason: 'Review' } },
    { ...patch, waiting: { kind: 'user', reason: ' ' } },
    { ...team, memberThreadIds: ['two', 'two'] },
    { ...team, memberThreadIds: [{ threadId: 'one', projectId: 'project' }] },
    { ...base, type: 'markRead', resultId: 'one', version: 2 },
  ])
    expect(teamCommandSchema.safeParse(invalid).success).toBe(false);
});

it('bounds task requirements, choices, milestones and role descriptions at the wire', () => {
  const patch = {
    type: 'updateTask',
    requestKey: 'x',
    teamId: 't',
    taskId: 'a',
    expectedVersion: 2,
  };
  const edge = { taskId: 'b', milestone: 'published' };
  const role = { threadId: 'a', role: 'Reviewer' };
  const team = {
    type: 'createTeam',
    requestKey: 't',
    leaderThreadId: 'a',
    memberThreadIds: [],
    name: 'A',
  };
  const waiting = { kind: 'user', reason: 'Ship?', options: ['Yes', 'No'] };
  for (const fields of [
    { dependencies: [edge, edge] },
    { dependencies: [{ ...edge, milestone: 'done' }] },
    { evidence: [{ milestone: 'merged', url: 'https://user@example.org' }] },
    { waiting: { ...waiting, options: [' '] } },
    { waiting: { ...waiting, kind: 'other', target: 'B' } },
    { deliverable: ' ' },
    { deferredUntil: '2026-02-29' },
    { dispatch: {} },
    { decisions: [] },
    { decisionPending: true },
  ])
    expect(teamCommandSchema.safeParse({ ...patch, ...fields }).success).toBe(false);
  expect(teamCommandSchema.safeParse({ ...team, memberRoles: [role, role] }).success).toBe(false);
  for (const command of [
    { ...team, memberRoles: [role] },
    { ...patch, waiting, dependencies: [edge], deliverable: 'Link', deferredUntil: '2027-01-02' },
    {
      ...patch,
      dependencies: [],
      evidence: [],
      parentTaskId: null,
      deliverable: null,
      deferredUntil: null,
    },
    { ...patch, type: 'decideTask', answer: 'Yes' },
    { ...patch, type: 'dispatchTask' },
  ])
    expect(teamCommandSchema.parse(command)).toEqual(command);
});

it('requires explicit routing for historical questions and protects decision provenance', () => {
  const question = { kind: 'user', reason: 'Ship?' } as const;
  expect(isUserWaiting(question)).toBe(false);
  expect(isUserWaiting({ ...question, audience: 'leader' })).toBe(false);
  expect(isUserWaiting({ ...question, audience: 'user' })).toBe(true);
  const base = { requestKey: 'route', teamId: 'one', taskId: 'task', expectedVersion: 1 };
  const route = { ...base, type: 'setWaitingAudience', audience: 'user' };
  const brief = { context: 'Choice', impact: 'One day', recommendation: 'Wait' };
  expect(teamCommandSchema.parse(route)).toEqual(route);
  for (const input of [
    { ...route, audience: 'public' },
    { ...route, brief: { ...brief, context: ' ' } },
    { ...route, brief: { ...brief, impact: 'a'.repeat(1001) } },
    { ...route, brief, audience: 'leader' },
    { ...base, type: 'updateTask', waiting: { ...question, brief } },
    { ...route, answer: 'Yes' },
    { ...base, type: 'decideTask', answer: 'Yes', answeredBy: { kind: 'user' } },
    {
      ...base,
      type: 'updateTask',
      waiting: { ...question, kind: 'other', target: 'Other', audience: 'user' },
    },
  ])
    expect(teamCommandSchema.safeParse(input).success).toBe(false);
});
