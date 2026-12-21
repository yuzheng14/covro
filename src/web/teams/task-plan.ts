import type { Team, TeamTask } from '../../shared/teams';
import { createsTaskCycle, needsAssigneePickup, unmetPrerequisites } from '../../shared/team-plan';
import { t } from '../i18n';
import { label, memberName, type TaskDraft } from './board';

export function taskRows(tasks: TeamTask[]) {
  const children = new Map<string | undefined, TeamTask[]>();
  for (const task of tasks) {
    const group = children.get(task.parentTaskId) ?? [];
    group.push(task);
    children.set(task.parentTaskId, group);
  }
  const rows: { task: TeamTask; depth: number; children: TeamTask[] }[] = [];
  const seen = new Set<string>();
  // A partial snapshot may omit the parent. Keep every visible task reachable exactly once.
  const ids = new Set(tasks.map((task) => task.id));
  const roots = tasks.filter((task) => !task.parentTaskId || !ids.has(task.parentTaskId));
  for (const root of [...roots, ...tasks]) {
    const stack = [{ task: root, depth: 0 }];
    while (stack.length) {
      const { task, depth } = stack.pop()!;
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      const group = children.get(task.id) ?? [];
      rows.push({ task, depth, children: group });
      for (let i = group.length - 1; i >= 0; i--) stack.push({ task: group[i]!, depth: depth + 1 });
    }
  }
  return rows;
}

export function taskCaption(team: Team, task: TeamTask) {
  const owner = team.members.find((member) => member.threadId === task.assigneeThreadId);
  const project =
    owner && owner.available ? (owner.projectId ?? t('common:unassigned')) : undefined;
  const duplicate = team.tasks.some((other) => other.id !== task.id && other.title === task.title);
  return [task.title, memberName(team, task.assigneeThreadId), project, duplicate && task.id]
    .filter(Boolean)
    .join(' · ');
}

export function evidenceLink(value: string) {
  const url = URL.parse(value);
  return url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    ? url
    : undefined;
}

export function taskPlanError(team: Team, task: TeamTask | undefined, draft: TaskDraft) {
  const { parentTaskId, dependencies, evidence, status } = draft;
  const tasks = new Map(team.tasks.map((item) => [item.id, item]));
  const parent = parentTaskId ? tasks.get(parentTaskId) : undefined;
  if (parentTaskId && !parent) return label('missingTask');
  if (
    parent &&
    ['done', 'cancelled'].includes(parent.status) &&
    (task?.assigneeThreadId !== draft.assigneeThreadId || !['done', 'cancelled'].includes(status))
  )
    return label('closedParent');
  const edges = new Set<string>();
  for (const edge of dependencies) {
    if (!edge.taskId) return label('chooseTask');
    if (!tasks.has(edge.taskId)) return label('missingTask');
    const key = edge.milestone + ':' + edge.taskId;
    if (edges.has(key)) return label('duplicateEdge');
    edges.add(key);
  }
  if (createsTaskCycle(team.tasks, task?.id, parentTaskId, dependencies)) return label('cycle');
  if (evidence.some((item) => !evidenceLink(item.url))) return label('invalidEvidence');
  if (
    task &&
    task.assigneeThreadId === draft.assigneeThreadId &&
    (status === 'done' || status === 'cancelled') &&
    task.openChildCount
  )
    return label('finishChildren');
  if (
    task &&
    task.assigneeThreadId === draft.assigneeThreadId &&
    (status !== task.status ||
      (status === 'done' &&
        (task.parentTaskId !== draft.parentTaskId ||
          JSON.stringify(task.dependencies ?? []) !== JSON.stringify(dependencies)))) &&
    (status === 'done' || status === 'in_progress')
  ) {
    if (task.deferredUntil) return label('deferred');
    if (needsAssigneePickup(task)) return label('pickupRequired');
    if (unmetPrerequisites(tasks, dependencies).length) return label('missingEvidence');
  }
}
