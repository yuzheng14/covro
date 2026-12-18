import { expect, it } from 'vitest';
import { teamCommandSchema } from '../../src/shared/teams.js';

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
