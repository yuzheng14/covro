import { isUserWaiting, type Team, type TeamTask } from '../../shared/teams';
import { taskPath, unmetPrerequisites } from '../../shared/team-plan';

// Calendar dates are local days. An instant from another client keeps its offset.
export function reviewDate(value: string) {
  return new Date(value.length === 10 ? value + 'T00:00' : value);
}

export function localDay(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export function followups(team: Team, now: number) {
  const tasks = new Map(team.tasks.map((task) => [task.id, task]));
  const available = new Set(team.members.filter((m) => m.available).map((m) => m.threadId));
  // A leader-only or legacy result still counts as a delivery on its own task.
  const parents = new Set(team.tasks.map((task) => task.parentTaskId));
  const delivered = new Set(team.results.map((result) => result.taskId));
  // A previous user decision does not make a newer internal question public.
  const rows = team.tasks.map((task) => {
    const internal = task.waiting?.kind === 'user' && !isUserWaiting(task.waiting);
    const decisions = task.decisions?.filter((d) => d.audience === 'user') ?? [];
    const pending =
      task.status === 'assigned' &&
      !task.waiting &&
      task.decisionPending &&
      task.decisions?.at(-1)?.audience === 'user';
    const active = task.status !== 'cancelled' && task.status !== 'done';
    const deferred = active && !!task.deferredUntil;
    const due = deferred && reviewDate(task.deferredUntil!).getTime() <= now;
    const missing = task.unmetDependencies ?? unmetPrerequisites(tasks, task.dependencies ?? []);
    // Even finished work may rely on a milestone whose evidence disappeared.
    const review =
      missing.length > 0 &&
      task.status !== 'cancelled' &&
      ((task.status !== 'assigned' && task.status !== 'unassigned') ||
        (!!task.dispatch && task.dispatch.status !== 'failed'));
    const ownerAvailable = !!task.assigneeThreadId && available.has(task.assigneeThreadId);
    const ready =
      task.status === 'assigned' &&
      ownerAvailable &&
      !deferred &&
      !task.waiting &&
      !missing.length &&
      !task.dispatch?.accepted;
    // Grouping work and recording milestones don't require a separate result card.
    const missingResult =
      task.status === 'done' &&
      !parents.has(task.id) &&
      !task.evidence?.length &&
      !delivered.has(task.id);
    const check =
      missingResult ||
      review ||
      due ||
      (active &&
        !deferred &&
        (!!task.waiting ||
          missing.length > 0 ||
          (task.status !== 'unassigned' &&
            (!ownerAvailable ||
              task.status === 'assigned' ||
              !task.nextStep.trim() ||
              !!task.openChildCount))));
    return {
      task,
      active,
      deferred,
      due,
      missing,
      review,
      missingResult,
      ownerAvailable,
      ready,
      check,
      internal,
      pending,
      decisions,
    };
  });
  return {
    tasks,
    rows,
    questions: rows.filter(
      (r) => r.task.status === 'blocked' && isUserWaiting(r.task.waiting) && (!r.deferred || r.due),
    ),
    history: rows.filter((r) => r.decisions.length),
    pendingChanges: rows.filter((r) => r.pending),
    checks: rows
      .filter((r) => r.check && !r.internal)
      .sort((a, b) => Number(b.review) - Number(a.review) || Number(b.due) - Number(a.due)),
    ready: rows.filter((r) => r.ready),
    deferred: rows.filter((r) => r.deferred && !r.internal),
    active: rows.filter((r) => r.active && !r.internal),
  };
}
export type Followup = ReturnType<typeof followups>['checks'][number];

export function currentQuestion(task: TeamTask) {
  if (task.status === 'blocked' && task.waiting?.kind === 'user') {
    return {
      text: task.waiting.reason,
      acceptance: task.waiting.acceptance,
      outcome: undefined,
      brief: task.waiting.brief,
      options: task.waiting.options,
      answer: '',
      reason: '',
    };
  }
  const latest = task.decisions?.at(-1);
  if (task.status === 'assigned' && task.decisionPending && latest) {
    return {
      text: latest.question,
      acceptance: latest.acceptance,
      outcome: latest.outcome,
      brief: latest.brief,
      options: latest.options,
      answer: latest.answer,
      reason: latest.reason ?? '',
    };
  }
}

export function byRoot(tasks: TeamTask[], rows: Followup[]) {
  const roots = new Map<string, { root: TeamTask; entries: { row: Followup; path: string }[] }>();
  for (const row of rows) {
    const path = taskPath(tasks, row.task.id);
    const root = path[0] ?? row.task;
    const group = roots.get(root.id) ?? { root, entries: [] };
    group.entries.push({
      row,
      path: path
        .slice(0, -1)
        .map((item) => item.title)
        .join(' › '),
    });
    roots.set(root.id, group);
  }
  return [...roots.values()];
}
