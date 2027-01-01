import type {
  Team,
  TeamCommand,
  TeamDependency,
  TeamEvidence,
  TeamReceipt,
  TeamSource,
  TeamsSnapshot,
  TeamTask,
  TeamWaiting,
} from '../../shared/teams';
import { t } from '../i18n';

export interface TeamBoardProps {
  team: Team;
  onCommand: (command: TeamCommand) => Promise<TeamReceipt>;
  onLocateTask?: (taskId: string) => void;
  onRefresh?: () => Promise<TeamsSnapshot | undefined>;
  onOpenSource: (source: TeamSource) => void;
}

export function label(
  key: keyof typeof import('../i18n/locales/en/teamBoard.json'),
  values?: Record<string, unknown>,
) {
  return t(`teamBoard:${key}`, values);
}

export function memberName(team: Team, id: string | null) {
  if (!id) return label('noAssignee');
  const member = team.members.find((m) => m.threadId === id);
  if (!member?.available) return label('unavailable');
  // A title can be shared even by sessions in the same project.
  return team.members.some((m) => m !== member && m.title === member.title)
    ? `${member.title} · ${member.projectId ?? t('common:unassigned')} · ${id}`
    : member.title;
}

/** Suggestions only. Keep an explicit assignment and the order of equal matches. */
export function assigneeOptions(team: Team) {
  const roles = new Map(team.memberRoles?.map((r) => [r.threadId, r.role]));
  return team.members
    .filter((m) => m.available)
    .sort((a, b) => Number(!!b.resident) - Number(!!a.resident))
    .map(({ threadId, resident }) => {
      const name = memberName(team, threadId);
      const role = roles.get(threadId);
      return {
        threadId,
        label: [name, role !== name && role, resident && t('teamRoles:resident')]
          .filter(Boolean)
          .join(' · '),
      };
    });
}

export function canOpen(team: Team, source: TeamSource) {
  return team.members.some(
    (m) => m.available && m.threadId === source.threadId && m.projectId === source.projectId,
  );
}

export interface TaskDraft {
  title: string;
  assigneeThreadId: string | null;
  nextStep: string;
  status: TeamTask['status'];
  kind: TeamWaiting['kind'];
  target: string;
  reason: string;
  options: string[];
  acceptance?: TeamWaiting['acceptance'];
  parentTaskId?: string;
  deliverable: string;
  dependencies: TeamDependency[];
  evidence: TeamEvidence[];
}

export function taskDraft(task?: TeamTask, parentTaskId?: string): TaskDraft {
  return {
    title: task?.title ?? '',
    assigneeThreadId: task?.assigneeThreadId ?? null,
    nextStep: task?.nextStep ?? '',
    status: task?.status ?? 'unassigned',
    kind: task?.waiting?.kind ?? 'user',
    target: task?.waiting?.target ?? '',
    reason: task?.waiting?.reason ?? '',
    options: task?.waiting?.options ?? [],
    acceptance: task?.waiting?.acceptance,
    parentTaskId: task?.parentTaskId ?? parentTaskId,
    deliverable: task?.deliverable ?? '',
    dependencies: task?.dependencies ?? [],
    evidence: task?.evidence ?? [],
  };
}

type Create = Omit<Extract<TeamCommand, { type: 'createTask' }>, 'requestKey'>;
type Update = Omit<Extract<TeamCommand, { type: 'updateTask' }>, 'requestKey'>;

export function taskChange(
  teamId: string,
  task: TeamTask | undefined,
  draft: TaskDraft,
): Create | Update | undefined {
  const { assigneeThreadId, status, kind, nextStep } = draft;
  const title = draft.title.trim();
  if (!title) return;
  const deliverable = draft.deliverable.trim();
  const evidence = draft.evidence.map(({ url, milestone, note }) => ({
    milestone,
    url: url.trim(),
    ...(note?.trim() && { note: note.trim() }),
  }));
  const { parentTaskId, dependencies } = draft;
  if (!task)
    return {
      type: 'createTask',
      teamId,
      title,
      assigneeThreadId,
      nextStep,
      ...(parentTaskId && { parentTaskId }),
      ...(deliverable && { deliverable }),
      ...(dependencies.length > 0 && { dependencies }),
      ...(evidence.length > 0 && { evidence }),
    };

  const patch: Partial<Update> = {};
  if (task.parentTaskId !== parentTaskId) patch.parentTaskId = parentTaskId ?? null;
  if (task.deliverable?.trim() !== (deliverable || undefined))
    patch.deliverable = deliverable || null;
  if (!sameEdges(task.dependencies ?? [], dependencies)) patch.dependencies = dependencies;
  if (!sameEvidence(task.evidence ?? [], evidence)) patch.evidence = evidence;
  if (title !== task.title.trim()) patch.title = title;
  if (nextStep !== task.nextStep) patch.nextStep = nextStep;
  if (assigneeThreadId !== task.assigneeThreadId) {
    // The server resets ownership and the handoff. Never carry a previous owner's progress over.
    patch.assigneeThreadId = assigneeThreadId;
  } else {
    if (status !== task.status) patch.status = status;
    if (status === 'blocked') {
      const reason = draft.reason.trim();
      const target = kind === 'other' ? draft.target.trim() : undefined;
      if (!reason || target === '') return;
      const previous = task.waiting;
      const acceptance = kind === 'user' ? draft.acceptance : undefined;
      if (acceptance && (!acceptance.steps.trim() || !acceptance.expected.trim())) return;
      const options = kind === 'user' && !acceptance ? draft.options.map((v) => v.trim()) : [];
      if (options.some((v) => !v)) return;
      if (
        previous?.kind !== kind ||
        previous.acceptance?.steps !== acceptance?.steps ||
        previous.acceptance?.expected !== acceptance?.expected ||
        JSON.stringify(previous.options ?? []) !== JSON.stringify(options) ||
        previous.reason.trim() !== reason ||
        (kind === 'other' && previous.target?.trim() !== target)
      ) {
        patch.waiting = {
          kind,
          reason,
          ...(target && { target }),
          ...(acceptance && { requestType: 'acceptance', acceptance, audience: 'user' }),
          // Editing choices must not forward an internal or legacy question.
          ...(kind === 'user' &&
            previous?.kind === 'user' && { audience: previous.audience ?? 'leader' }),
          ...(options.length > 0 && { options }),
          ...(previous?.kind === kind && previous.source && { source: previous.source }),
        };
      }
    } else if (task.waiting) patch.waiting = null;
  }
  if (Object.keys(patch).length === 0) return;
  return { type: 'updateTask', teamId, taskId: task.id, expectedVersion: task.version, ...patch };
}

function sameEdges(a: TeamDependency[], b: TeamDependency[]) {
  return (
    a.length === b.length &&
    a.every((edge, i) => edge.taskId === b[i]?.taskId && edge.milestone === b[i]?.milestone)
  );
}
function sameEvidence(a: TeamEvidence[], b: TeamEvidence[]) {
  return (
    a.length === b.length &&
    a.every(
      (item, i) =>
        item.milestone === b[i]?.milestone &&
        item.url.trim() === b[i]?.url &&
        item.note?.trim() === b[i]?.note,
    )
  );
}
