import type { ApprovalReference } from '../../shared/types';
import type { TeamsSnapshot } from '../../shared/teams';
import type { BriefingSnapshot } from './client';

function roster(snapshot: TeamsSnapshot, leader: string, ref: ApprovalReference) {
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
