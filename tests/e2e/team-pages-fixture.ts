import type { Route } from '@playwright/test';
import type { Team, TeamsSnapshot } from '../../src/shared/teams';
import type {
  TeamNode,
  TeamCounts,
  TeamOverview,
  TeamPageRequest,
} from '../../src/shared/team-pages';
import { taskForest } from '../../src/web/teams/task-tree';
import { boardView } from '../../src/web/teams/board-view';
import { followups } from '../../src/web/teams/followups';
import { taskPath } from '../../src/shared/team-plan';

// Legacy component fixtures describe a small, complete graph. Project it into
// the read protocol in tests only. The gateway specs exercise real SQLite pages.
export function fixturePages(snapshot: TeamsSnapshot, selected?: string) {
  const teams = snapshot.teams.map(({ tasks, results, ...team }) => ({
    ...team,
    unreadCount: results.filter((r) => r.audience === 'user' && r.version > r.readVersion).length,
    waitingCount: tasks.filter((t) => t.waiting?.audience === 'user').length,
    activeAssignees: tasks.flatMap((t) => t.assigneeThreadId ?? []),
  }));
  const team: Team = snapshot.teams.find((t) => t.id === selected) ??
    snapshot.teams[0] ?? {
      id: '',
      name: '',
      version: 0,
      leaderThreadId: '',
      members: [],
      tasks: [],
      results: [],
    };
  const data = followups(team, Date.now());
  const forest = taskForest(team, data.tasks);
  const view = boardView(forest, data);
  for (const header of teams) if (header.id === team.id) header.unreadCount = view.unread.size;
  const counts = {
    all: team.tasks.length,
    closedRoots: view.groups.filter((g) => g.closed).length,
    openRoots: view.groups.filter((g) => !g.closed).length,
    urgent: data.checks.filter((r) => r.due || r.review).length,
    unread: teams.find((t) => t.id === team.id)?.unreadCount ?? 0,
    issues: view.issues.size,
    blockers: view.issues.size - data.questions.length,
  } as TeamCounts;
  for (const key of [
    'questions',
    'checks',
    'ready',
    'history',
    'pendingChanges',
    'active',
    'deferred',
  ] as const)
    counts[key] = data[key].length;
  const path = (id: string) => taskPath(team.tasks, id);
  const nodes = new Map<string, TeamNode>();
  for (const row of data.rows) {
    const { task, review, due, missingResult } = row;
    const bucket = view.groups.find((g) => g.group.root.id === task.id);
    const subtree = { ...counts };
    if (bucket) {
      for (const [key, list] of Object.entries(bucket.group.groups))
        subtree[key as keyof TeamCounts] = list.length;
      Object.assign(subtree, {
        blockers: bucket.blockers.length,
        unread: bucket.fresh.length,
        seen: bucket.seen.length,
        total: bucket.group.total,
      });
    }
    const children = team.tasks.filter((t) => t.parentTaskId === task.id);
    subtree.issues = view.counts.get(task.id) ?? 0;
    nodes.set(task.id, {
      task,
      issue: view.issues.get(task.id),
      counts: subtree,
      review,
      due,
      missingResult,
      closed: bucket?.closed ?? false,
      childCount: children.length,
      closedChildCount: 0,
      issueChildCount: children.filter((c) => view.counts.has(c.id)).length,
      unread: view.unread.has(task.id),
      question: bucket?.questions[0] ? { task: bucket.questions[0] } : undefined,
      blocker: bucket?.blockers[0]
        ? { task: bucket.blockers[0].task, issue: bucket.blockers[0].reason }
        : undefined,
      latest: bucket?.latest,
      path: path(task.id),
    });
  }
  const all = [...nodes.values()];
  function page<T>(items: T[]) {
    return { items, total: items.length };
  }
  const roots = page(
    view.groups
      .filter((g) => !g.closed)
      .toSorted((a, b) => a.priority - b.priority)
      .map((g) => nodes.get(g.group.root.id)!),
  );
  const overview: TeamOverview = {
    ...snapshot,
    teams,
    teamId: team.id || undefined,
    roots,
    counts,
  };
  function read(query: TeamPageRequest) {
    switch (query.kind) {
      case 'children':
        return {
          pages: query.branches.map((b) =>
            page(
              all.filter(
                (n) =>
                  n.task.parentTaskId === b.parentTaskId &&
                  (b.filter === 'all' ||
                    (b.filter === 'issues'
                      ? n.counts.issues
                      : b.filter === 'closed'
                        ? n.closed
                        : !n.closed)),
              ),
            ),
          ),
        };
      case 'flat': {
        const f = query.filter;
        if (f === 'blockers') return page(all.filter((n) => n.issue && n.issue !== 'questions'));
        if (f in data) return page(data[f as 'checks'].map((r) => nodes.get(r.task.id)!));
        const group = forest.find((g) => g.root.id === query.rootTaskId);
        return page(group ? group.groups[f as 'done'].map((r) => nodes.get(r.task.id)!) : all);
      }
      case 'path':
        return { nodes: path(query.taskId).map((t) => nodes.get(t.id)!) };
      case 'detail':
        return { task: data.tasks.get(query.taskId), dependencies: team.tasks };
      case 'results':
        return page(
          team.results
            .filter(
              (r) =>
                (query.taskId ? r.taskId === query.taskId : r.audience === 'user') &&
                (!query.rootTaskId || path(r.taskId)[0]?.id === query.rootTaskId) &&
                (query.filter === 'all' ||
                  (query.filter === 'unread') === r.version > r.readVersion),
            )
            .map((r) => ({
              ...r,
              path: path(r.taskId),
              excerpt: query.taskId && r.audience === 'user' ? r.summary : undefined,
            })),
        );
      case 'result':
      case 'revision':
      case 'history': {
        const result = team.results.find((r) => r.id === query.resultId)!;
        if (query.kind === 'result') return { result, historyCount: result.history.length };
        if (query.kind === 'revision')
          return { revision: result.history.find((r) => r.version === query.resultVersion) };
        return page(result.history);
      }
      case 'progress':
        return page([]);
      case 'brief':
        throw Error('Unexpected brief');
    }
  }
  return { overview, read };
}
export function mockTeamPage(route: Route, snapshot: TeamsSnapshot) {
  const url = new URL(route.request().url());
  if (url.pathname === '/api/teams/overview')
    return route.fulfill({
      json: fixturePages(snapshot, url.searchParams.get('teamId') ?? undefined).overview,
    });
  if (url.pathname === '/api/teams/page') {
    const query = route.request().postDataJSON();
    return route.fulfill({
      json: { version: snapshot.version, ...fixturePages(snapshot, query.teamId).read(query) },
    });
  }
}
