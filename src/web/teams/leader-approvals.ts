import type { TeamRequestReference } from '../../shared/team-pages';
import type { ApprovalReference } from '../../shared/types';
import type { TeamsSnapshot } from '../../shared/teams';
import type { BriefingSnapshot } from './client';

function roster(
  snapshot: TeamsSnapshot,
  leader: string,
  ref: Pick<ApprovalReference, 'threadId' | 'projectId'>,
) {
  if (!snapshot.enabled || leader === ref.threadId) return [];
  return snapshot.teams.filter(
    (team) =>
      team.leaderThreadId === leader &&
      team.members.some((m) => m.available && m.threadId === leader) &&
      team.members.some(
        (m) => m.available && m.threadId === ref.threadId && m.projectId === ref.projectId,
      ),
  );
}

export function hasMember(snapshot: TeamsSnapshot, leader: string, ref: ApprovalReference) {
  return roster(snapshot, leader, ref).length > 0;
}

export function approvalRows(snapshot: BriefingSnapshot, leader: string, epoch: string) {
  return (snapshot.approvals ?? []).flatMap((ref) => {
    if (ref.codexEpoch !== epoch) return [];
    const teams = roster(snapshot, leader, ref);
    const member = teams[0]?.members.find((m) => m.threadId === ref.threadId);
    if (!member) return [];
    // A delivery receipt proves only that a task was dispatched in the same
    // turn. A source link, a title or even a sole assignee cannot prove that.
    const deliveries = ref.turnId
      ? teams.flatMap((team) =>
          team.tasks.filter(
            (task) =>
              task.assigneeThreadId === ref.threadId &&
              task.dispatch?.assigneeThreadId === ref.threadId &&
              task.dispatch.status === 'delivered' &&
              task.dispatch.turnId === ref.turnId,
          ),
        )
      : [];
    return [
      {
        ref,
        title: member.title,
        task: deliveries.length === 1 ? deliveries[0]?.title : undefined,
      },
    ];
  });
}

function approvalKey(ref: ApprovalReference) {
  return JSON.stringify([
    ref.threadId,
    ref.projectId,
    ref.turnId,
    ref.actionId,
    ref.codexEpoch,
    ref.rpcId,
    ref.kind,
  ]);
}

function sourceKey(ref: TeamRequestReference) {
  return JSON.stringify([ref.threadId, ref.target.kind, ref.target.id]);
}

function versionKey(ref: TeamRequestReference) {
  return JSON.stringify([
    sourceKey(ref),
    ref.kind,
    ref.projectId,
    ref.turnId,
    ref.teamId,
    ref.taskId,
    ref.version,
  ]);
}

export type LeaderRow = {
  key: string;
  title: string;
  task?: string;
  projectId: string | null;
} & (
  { kind: 'approval'; ref: ApprovalReference } | { kind: 'question'; ref: TeamRequestReference }
);

// An explicitly forwarded stage decision is a separate user decision. Join only
// native requests to their original actions, never to similar question text.
export function leaderRows(snapshot: BriefingSnapshot, leader: string, epoch: string) {
  const live = new Map<string, TeamRequestReference | null>();
  for (const ref of snapshot.requests ?? []) {
    const key = sourceKey(ref);
    const previous = live.get(key);
    // Do not guess if a response contains competing versions of one target.
    live.set(
      key,
      previous === undefined || (previous && versionKey(previous) === versionKey(ref)) ? ref : null,
    );
  }
  const groups = new Map<string, LeaderRow[]>();
  function add(row: LeaderRow, task?: TeamRequestReference) {
    const key = task ? JSON.stringify([task.teamId, task.taskId]) : row.key;
    const rows = groups.get(key) ?? [];
    rows.push(row);
    groups.set(key, rows);
  }
  const seen = new Set<string>();
  for (const { ref, title, task } of approvalRows(snapshot, leader, epoch)) {
    const key = JSON.stringify([ref.threadId, 'action', ref.actionId]);
    if (seen.has(key)) continue;
    seen.add(key);
    const request = live.get(key);
    const match =
      request?.kind === 'approval' &&
      request.approval &&
      approvalKey(request.approval) === approvalKey(ref) &&
      request.turnId === ref.turnId &&
      request.projectId === ref.projectId &&
      roster(snapshot, leader, ref).some((team) => team.id === request.teamId)
        ? request
        : undefined;
    add(
      {
        kind: 'approval',
        key: JSON.stringify([approvalKey(ref), match && versionKey(match)]),
        projectId: ref.projectId,
        ref,
        title,
        task: match?.taskTitle ?? task,
      },
      match,
    );
  }
  for (const [key, ref] of live) {
    if (!ref || ref.kind !== 'question' || seen.has(key)) continue;
    const team = roster(snapshot, leader, ref).find((team) => team.id === ref.teamId);
    const member = team?.members.find((m) => m.threadId === ref.threadId);
    if (!member) continue;
    add(
      {
        kind: 'question',
        key: versionKey(ref),
        projectId: ref.projectId,
        ref,
        title: member.title,
        task: ref.taskTitle,
      },
      ref,
    );
  }
  return [...groups.values()].flat();
}
