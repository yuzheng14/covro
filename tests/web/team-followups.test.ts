import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TeamDecisions } from '../../src/web/teams/TeamFollowups';
import { describe, expect, it } from 'vitest';
import type { Team, TeamTask } from '../../src/shared/teams';
import { byRoot, followups, localDay, reviewDate } from '../../src/web/teams/followups';

const source = { threadId: 'a', projectId: null };
const team: Team = {
  name: 'test',
  id: 't',
  leaderThreadId: 'a',
  version: 3,
  members: [{ ...source, available: true, title: 'Editor' }],
  tasks: [],
  results: [],
};
const task: TeamTask = {
  id: 'review',
  version: 2,
  assigneeThreadId: 'a',
  title: 'Review',
  nextStep: 'Inspect',
  status: 'assigned',
  waiting: null,
  source,
};
const now = new Date(2026, 11, 10, 12).getTime();
const collect = (...changes: Partial<TeamTask>[]) =>
  followups(
    { ...team, tasks: changes.map((patch, i) => ({ ...task, id: String(i), ...patch })) },
    now,
  );
const ids = (rows: { task: TeamTask }[]) => rows.map((row) => row.task.id);
const dependency = { taskId: '0', milestone: 'merged' as const };

describe('task follow-ups', () => {
  it('lists unclaimed assignments only when the owner can pick them up', () => {
    const dispatch = {
      operationId: 'sent',
      assigneeThreadId: 'a',
      status: 'delivered' as const,
      accepted: false,
    };
    const data = collect(
      { dispatch },
      { status: 'in_progress', dispatch: { ...dispatch, accepted: true } },
      { assigneeThreadId: 'lost' },
      { status: 'unassigned', assigneeThreadId: null },
      { unmetDependencies: [dependency] },
      { status: 'blocked', waiting: { kind: 'other', reason: 'Waiting for input', target: 'UX' } },
      { decisionPending: true },
    );
    expect(ids(data.ready)).toEqual(['0', '6']);
    expect(ids(data.checks)).toEqual(['0', '2', '3', '4', '5', '6']);
  });
  it('checks missing results on leaves without evidence, not on grouping tasks or merged work', () => {
    const done = { status: 'done' as const };
    const data = collect(
      done,
      { ...done, parentTaskId: '0' },
      { ...done, evidence: [{ milestone: 'merged', url: 'https://example.org/pr' }] },
      { ...done, evidence: [{ milestone: 'published', url: 'https://example.org/release' }] },
      {
        ...done,
        dependencies: [dependency],
        evidence: [{ milestone: 'merged', url: 'https://example.org/downstream' }],
      },
    );
    expect(ids(data.checks)).toEqual(['4', '1']);
    expect(data.checks.map((row) => row.missingResult)).toEqual([false, true]);
  });
  it('rechecks downstream work after evidence is withdrawn without changing status', () => {
    const upstream = {
      status: 'done' as const,
      evidence: [{ milestone: 'merged' as const, url: 'https://example.org' }],
    };
    const downstream = { dependencies: [dependency] };
    expect(ids(collect(upstream, downstream).ready)).toEqual(['1']);
    const data = collect(
      { ...upstream, evidence: [] },
      downstream,
      { ...downstream, status: 'in_progress' },
      { ...downstream, status: 'done' },
      { ...downstream, status: 'cancelled' },
    );
    expect(ids(data.checks)).toEqual(['2', '3', '0', '1']);
    expect(data.checks.map((r) => r.review)).toEqual([true, true, false, false]);
    expect(data.ready).toHaveLength(0);
    expect(data.tasks.get('2')?.status).toBe('in_progress');
    expect(
      collect(upstream, { ...downstream, unmetDependencies: [dependency] }).ready,
    ).toHaveLength(0);
  });
  it('resurfaces deferrals on their local day but never resumes work', () => {
    const data = collect(
      { deferredUntil: '2026-12-11' },
      { deferredUntil: '2026-12-10' },
      { status: 'in_progress', nextStep: ' ' },
      { status: 'in_progress', openChildCount: 2 },
      { status: 'done', deferredUntil: '2026-12-01' },
    );
    expect(ids(data.deferred)).toEqual(['0', '1']);
    expect(ids(data.checks)).toEqual(['1', '2', '3', '4']);
    expect(data.ready).toHaveLength(0);
    expect(localDay(reviewDate('2026-12-10'))).toBe('2026-12-10');
    expect(reviewDate('2026-12-10T03:30:00+08:00').toISOString()).toBe('2026-12-09T19:30:00.000Z');
  });
});

it('preserves independent release roots and issue paths and separates deferred questions', () => {
  const waiting = { kind: 'user' as const, audience: 'user' as const, reason: 'Select a cover' };
  const data = collect(
    { status: 'in_progress', title: '0.32' },
    { parentTaskId: '0', title: '#628', status: 'in_progress' },
    { parentTaskId: '1', waiting, status: 'blocked' },
    { title: '0.33', status: 'in_progress' },
    { parentTaskId: '3', waiting, status: 'blocked', deferredUntil: '2027-01-01' },
    { parentTaskId: '3', waiting, status: 'blocked' },
  );
  expect(ids(data.questions)).toEqual(['2', '5']);
  const groups = byRoot([...data.tasks.values()], data.questions);
  expect(groups.map((group) => group.root.title)).toEqual(['0.32', '0.33']);
  expect(groups[0]?.entries[0]?.path).toBe('0.32 › #628');
});

it('counts every audience, including legacy results, on the exact completed task', () => {
  const tasks = ['leader', 'user', 'legacy', 'missing'].map((id) => ({
    ...task,
    id,
    status: 'done' as const,
  }));
  const results = (['leader', 'user', undefined] as const).map((audience) => ({
    id: 'result-' + audience,
    taskId: audience ?? 'legacy',
    audience,
    source,
    version: 1,
    readVersion: 0,
    title: 'Delivered',
    summary: 'Conclusion',
    history: [],
  }));
  expect(ids(followups({ ...team, tasks, results }, now).checks)).toEqual(['missing']);
});
it('hides leader-only or unclassified questions and does not resurrect an older user handoff', () => {
  const waiting = { kind: 'user' as const, reason: 'Internal' };
  const prior = { version: 2, answer: 'Yes', question: 'Proceed?', audience: 'user' as const };
  const data = collect(
    { status: 'blocked', waiting },
    { status: 'blocked', waiting: { ...waiting, audience: 'leader' } },
    { status: 'blocked', waiting: { ...waiting, audience: 'user' } },
    { decisions: [prior, { ...prior, version: 3, audience: 'leader' }], decisionPending: true },
    { decisions: [{ ...prior, audience: undefined }], decisionPending: true },
  );
  expect(ids(data.questions)).toEqual(['2']);
  expect(ids(data.checks)).toEqual(['2', '3', '4']);
  expect(ids(data.history)).toEqual(['3']);
  expect(data.history[0]?.decisions).toEqual([prior]);
  expect(data.pendingChanges).toEqual([]);
});

it('shows the leader session only explicitly forwarded questions, with no internal context', () => {
  const member: TeamTask = {
    ...task,
    status: 'blocked',
    waiting: {
      kind: 'user',
      reason: 'Internal question',
      audience: 'leader',
      brief: {
        context: 'Private context',
        impact: 'Private impact',
        recommendation: 'Private recommendation',
      },
    },
  };
  const forwarded: TeamTask = {
    ...task,
    id: 'external',
    status: 'blocked',
    waiting: {
      kind: 'user',
      reason: 'Public question',
      audience: 'user',
      brief: {
        context: 'Public context',
        impact: 'Public impact',
        recommendation: 'Public recommendation',
      },
    },
  };
  function render(tasks: TeamTask[]) {
    return renderToStaticMarkup(
      createElement(TeamDecisions, {
        team: { ...team, tasks },
        onCommand: async () => {
          throw new Error('unexpected write');
        },
        onOpenSource: () => {},
      }),
    );
  }
  const followUp: TeamTask = {
    ...member,
    waiting: { kind: 'other', target: 'QA', reason: 'Please answer: approved?' },
  };
  const deferred = { ...forwarded, deferredUntil: '2099-01-01' };
  expect(render([member, followUp, deferred])).not.toMatch(
    /Internal question|Public question|Please answer|回答/,
  );
  // An unavailable report must not fall back to the available task creator.
  const unavailable = render([
    {
      ...forwarded,
      waiting: {
        ...forwarded.waiting!,
        source: { ...source, projectId: 'another', itemId: 'original' },
      },
    },
  ]);
  expect(unavailable).toContain('来源不可用');
  expect(unavailable).not.toMatch(/查看原问题|回原会话/);
  expect(unavailable).toContain('回答');
  const visible = render([member, forwarded]);
  expect(visible).toContain('Public question');
  expect(visible).not.toContain('Internal question');
  expect(visible).not.toContain('Inspect');
  expect(visible).not.toContain('Private');
  for (const value of Object.values(forwarded.waiting!.brief!)) expect(visible).toContain(value);
  const changed = {
    ...forwarded,
    status: 'assigned' as const,
    decisionPending: true,
    decisions: [
      { version: 3, question: 'Public question', answer: 'Done', audience: 'user' as const },
    ],
  };
  expect(collect(changed).pendingChanges).toHaveLength(0);
});
