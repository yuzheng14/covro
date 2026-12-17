import type {
  Team,
  TeamCommand,
  TeamReceipt,
  TeamSource,
  TeamTask,
  TeamWaiting,
} from '../../shared/teams';
import { t } from '../i18n';

export interface TeamBoardProps {
  team: Team;
  onCommand: (command: TeamCommand) => Promise<TeamReceipt>;
  onOpenSource: (source: TeamSource) => void;
}

export function label(
  key: keyof typeof import('../i18n/locales/en/teamBoard.json'),
  values?: Record<string, unknown>,
) {
  return t(`teamBoard:${key}`, values);
}

export function memberName(team: Team, id: string | null) {
  if (!id) return label('unassigned');
  const member = team.members.find((m) => m.threadId === id);
  if (!member?.available) return label('unavailable');
  // A title can be shared even by sessions in the same project.
  return team.members.some((m) => m !== member && m.title === member.title)
    ? `${member.title} · ${member.projectId ?? t('common:unassigned')} · ${id}`
    : member.title;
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
}

export function taskDraft(task?: TeamTask): TaskDraft {
  return {
    title: task?.title ?? '',
    assigneeThreadId: task?.assigneeThreadId ?? null,
    nextStep: task?.nextStep ?? '',
    status: task?.status ?? 'unassigned',
    kind: task?.waiting?.kind ?? 'user',
    target: task?.waiting?.target ?? '',
    reason: task?.waiting?.reason ?? '',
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
  if (!task) return { type: 'createTask', teamId, title, assigneeThreadId, nextStep };

  const patch: Partial<Update> = {};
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
      if (
        previous?.kind !== kind ||
        previous.reason.trim() !== reason ||
        (kind === 'other' && previous.target?.trim() !== target)
      ) {
        patch.waiting = {
          kind,
          reason,
          ...(target && { target }),
          ...(previous?.kind === kind && previous.source && { source: previous.source }),
        };
      }
    } else if (task.waiting) patch.waiting = null;
  }
  if (Object.keys(patch).length === 0) return;
  return { type: 'updateTask', teamId, taskId: task.id, expectedVersion: task.version, ...patch };
}
