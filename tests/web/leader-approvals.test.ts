import type { TeamRequestReference } from '../../src/shared/team-pages';
import { expect, it } from 'vitest';
import type { ApprovalEntry, ApprovalReference } from '../../src/shared/types';
import type { TeamTask } from '../../src/shared/teams';
import { approvalRows, leaderRows } from '../../src/web/teams/leader-approvals';
import { matchesApproval } from '../../src/web/lib/approval-reference';
import type { BriefingSnapshot } from '../../src/web/teams/client';

const ref: ApprovalReference = {
  projectId: null,
  threadId: 'member',
  turnId: 'turn',
  actionId: 'first',
  rpcId: 0,
  codexEpoch: 'epoch',
  kind: 'network',
};
const dispatch = {
  status: 'delivered' as const,
  operationId: 'delivery',
  assigneeThreadId: 'member',
  turnId: 'turn',
  accepted: true,
};
const task: TeamTask = {
  title: 'Review',
  status: 'in_progress',
  assigneeThreadId: 'member',
  version: 1,
  waiting: null,
  source: { threadId: 'member', projectId: null, turnId: 'turn', itemId: 'item' },
  id: 'task',
  nextStep: '',
};
function briefing(tasks: TeamTask[]): BriefingSnapshot {
  return {
    enabled: true,
    version: 1,
    waitingCount: 0,
    unreadCount: 0,
    approvals: [ref],
    teams: [
      {
        id: 'team',
        name: 'Release',
        version: 1,
        leaderThreadId: 'leader',
        results: [],
        tasks,
        members: ['leader', 'member'].map((threadId) => ({
          threadId,
          title: 'Review',
          available: true,
          projectId: null,
        })),
      },
    ],
  };
}
const rows = (snapshot: BriefingSnapshot) => approvalRows(snapshot, 'leader', 'epoch');

it('shows only a unique same-turn delivery, never infers a task from a source, title, or assignment', () => {
  const match = { ...task, dispatch };
  expect(rows(briefing([task]))[0]?.task).toBeUndefined();
  expect(rows(briefing([task, match]))[0]?.task).toBe('Review');
  expect(rows(briefing([match, { ...match, id: 'other' }]))[0]?.task).toBeUndefined();
  for (const patch of [
    { turnId: undefined },
    { turnId: 'old' },
    { assigneeThreadId: 'leader' },
    { status: 'queued' as const },
    { status: 'unknown' as const },
  ]) {
    expect(
      rows(briefing([{ ...task, dispatch: { ...dispatch, ...patch } }]))[0]?.task,
    ).toBeUndefined();
  }
  expect(rows(briefing([{ ...match, assigneeThreadId: 'leader' }]))[0]?.task).toBeUndefined();
});

it('keeps shared members unique and fails closed across role, ownership and epoch changes', () => {
  const snapshot = briefing([]);
  const team = snapshot.teams[0]!;
  snapshot.teams.push({ ...team, id: 'other' });
  expect(rows(snapshot)).toHaveLength(1);
  expect(rows({ ...snapshot, enabled: false })).toEqual([]);
  expect(approvalRows(snapshot, 'former', 'epoch')).toEqual([]);
  expect(approvalRows(snapshot, 'leader', 'new')).toEqual([]);
  for (const patch of [{ projectId: 'moved' }, { threadId: 'temporary' }, { threadId: 'leader' }])
    expect(rows({ ...snapshot, approvals: [{ ...ref, ...patch }] })).toEqual([]);
  team.members[1]!.available = false;
  expect(rows(snapshot)).toEqual([]);
});

it('binds a pending entry to the exact typed RPC, epoch, action, turn and session', () => {
  const action = { ...ref, status: 'pending' as const, title: 'Review', options: [] };
  const entry: ApprovalEntry = { threadId: 'member', projectId: null, title: 'Review', action };
  expect(matchesApproval(ref, entry)).toBe(true);
  for (const patch of [
    { rpcId: '0' },
    { rpcId: 1 },
    { actionId: 'retry' },
    { turnId: 'other' },
    { threadId: 'other' },
    { kind: 'file' as const },
    { codexEpoch: 'new' },
    { status: 'expired' as const },
  ]) {
    expect(matchesApproval(ref, { ...entry, action: { ...action, ...patch } })).toBe(false);
  }
  expect(matchesApproval(ref, { ...entry, projectId: 'moved' })).toBe(false);
  expect(matchesApproval(ref, { ...entry, threadId: 'other' })).toBe(false);
});

const request: TeamRequestReference = {
  kind: 'question',
  threadId: 'member',
  projectId: null,
  turnId: 'turn',
  teamId: 'team',
  taskId: 'task',
  taskTitle: 'Review',
  version: 'v1',
  target: { kind: 'question', id: 'first' },
};
const approval: TeamRequestReference = {
  ...request,
  kind: 'approval',
  target: { kind: 'action', id: 'first' },
  approval: ref,
};
const liveRows = (requests: TeamRequestReference[]) =>
  leaderRows({ ...briefing([]), approvals: [ref, ref], requests }, 'leader', 'epoch');

it('combines a native approval with its matching task once, keeping a separate question with the same id', () => {
  const current = liveRows([request, approval, request]);
  expect(current.map((row) => [row.kind, row.task])).toEqual([
    ['approval', 'Review'],
    ['question', 'Review'],
  ]);
  expect(liveRows([{ ...request, target: approval.target }])).toHaveLength(1);
  const changed = liveRows([
    { ...request, version: 'v2' },
    { ...approval, version: 'v2' },
  ]);
  expect(changed.some((row) => current.some((old) => old.key === row.key))).toBe(false);
});
it('drops ambiguous questions and detached members while keeping the verified approval entry', () => {
  expect(liveRows([request, { ...request, version: 'changed' }])).toHaveLength(1);
  for (const patch of [
    { projectId: 'moved' },
    { teamId: 'other' },
    { threadId: 'leader' },
    { threadId: 'former' },
  ]) {
    expect(liveRows([{ ...request, ...patch }]).map((row) => row.kind)).toEqual(['approval']);
  }
  expect(liveRows([{ ...approval, approval: { ...ref, rpcId: '0' } }])[0]?.task).toBeUndefined();
  expect(
    liveRows([{ ...approval, approval: { ...ref, codexEpoch: 'old' } }])[0]?.task,
  ).toBeUndefined();
});
