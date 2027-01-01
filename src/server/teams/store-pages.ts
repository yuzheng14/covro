import type { StandbyMember } from '../../shared/team-setup.js';
import { pendingMembers } from '../session-creation.js';
import { and, eq, sql } from 'drizzle-orm';
import type {
  TeamPageRequest,
  TeamOverview,
  TeamHeader,
  TeamPageData,
  TeamPageKind,
} from '../../shared/team-pages.js';
import type { Team } from '../../shared/teams.js';
import type { LiveRequest } from './requests.js';
import type { ApprovalReference } from '../../shared/types.js';
import type { AppDatabase } from '../db/index.js';
import { teams } from '../db/schema.js';
import { state, disabled, rosterRows } from './store-read.js';
import { changed, missing } from './page-window.js';
import { loadReviewPolicies } from './review-policy.js';
import { boardPage, headerCounts } from './page-board.js';
import { taskDetail } from './page-rows.js';
import { BoardIndex, emptyCounts } from './page-tree.js';
import { briefPage, resultPage } from './page-brief.js';
import type { OverviewInput } from './page-input.js';

export type BrowserQuery = TeamPageRequest | ({ kind: 'overview' } & OverviewInput);
function header({ tasks: _tasks, results: _results, ...team }: Team): TeamHeader {
  return { ...team, waitingCount: 0, unreadCount: 0 };
}

export class TeamPages {
  private readonly index = new BoardIndex();
  constructor(private readonly db: AppDatabase) {}
  // The original creation receipt is necessary: blank drafts, later joins
  // in unrelated teams and instruction verification are not start evidence.
  standby(teamId?: string) {
    return this.db.transaction((tx) => {
      if (!state(tx).enabled) disabled();
      return tx.all<Omit<StandbyMember, 'title'> & { teamId: string }>(sql`
      SELECT m.thread_id threadId, m.project_id projectId, m.role, g.name teamName, m.team_id teamId,
      CASE MAX(CASE
        WHEN json_extract(t.dispatch,'$.status')='queued' THEN 4
        WHEN json_extract(t.dispatch,'$.status') IN ('pending','unknown','delivered') THEN 3
        WHEN json_extract(t.dispatch,'$.status')='failed' THEN 2
        WHEN t.id IS NOT NULL THEN 1 ELSE 0 END)
      WHEN 4 THEN 'queued' WHEN 3 THEN 'pending' WHEN 2 THEN 'failed'
      WHEN 1 THEN 'assigned' ELSE 'standby' END startup
      FROM (${pendingMembers}) p
      JOIN team_members m ON m.thread_id=p.threadId AND m.team_id=p.teamId
      JOIN teams g ON g.id=m.team_id
      LEFT JOIN team_tasks t ON t.team_id=m.team_id AND t.assignee_thread_id=m.thread_id AND t.status NOT IN ('done','cancelled')
      WHERE m.project_id IS NOT NULL ${teamId ? sql`AND m.team_id=${teamId}` : sql``}
      GROUP BY m.thread_id,m.team_id ORDER BY m.rowid`);
    });
  }

  roster(q: BrowserQuery) {
    return this.db.transaction((tx) => {
      const current = state(tx);
      if (!current.enabled && q.kind !== 'overview') disabled();
      if ('version' in q && q.version !== undefined && q.version !== current.version) changed();
      const leader = 'leaderThreadId' in q ? q.leaderThreadId : undefined;
      const scope = and(
        q.kind !== 'overview' && q.kind !== 'brief' ? eq(teams.id, q.teamId) : undefined,
        leader ? eq(teams.leaderThreadId, leader) : undefined,
      );
      const list = current.enabled ? [...rosterRows(tx, scope, undefined, !!leader).values()] : [];
      if (!list.length && q.kind !== 'overview' && q.kind !== 'brief') missing();
      return { ...current, teams: list, unreadCount: 0, waitingCount: 0 };
    });
  }

  read(
    q: BrowserQuery,
    list: Team[],
    version: number,
    approvals: ApprovalReference[],
    live: LiveRequest[] = [],
  ): TeamOverview | TeamPageData[TeamPageKind] {
    return this.db.transaction((tx) => {
      const current = state(tx);
      if (current.version !== version) changed();
      if (q.kind === 'overview') {
        loadReviewPolicies(tx, list);
        const headers = list.map(header);
        if (current.enabled) headerCounts(tx, headers);
        const team = (q.teamId && headers.find((t) => t.id === q.teamId)) || headers[0];
        const totals = {
          unreadCount: headers.reduce((sum, t) => sum + t.unreadCount, 0),
          waitingCount: headers.reduce((sum, t) => sum + t.waitingCount, 0),
        };
        const base = { ...current, ...totals, teams: headers };
        if (!team) return { ...base, counts: emptyCounts(), roots: { items: [], total: 0 } };
        const { counts, data } = boardPage(tx, this.index, team, {
          kind: 'children',
          teamId: team.id,
          version,
          today: q.today,
          branches: [{ filter: 'overview', limit: q.limit }],
        });
        if (!('pages' in data) || !data.pages) changed();
        return { ...base, teamId: team.id, counts, roots: data.pages[0]! };
      }
      if (q.kind === 'brief') return briefPage(tx, list, q, version, approvals, live);
      if (q.kind === 'detail') return taskDetail(tx, q.teamId, q.taskId);
      if (q.kind === 'result' || q.kind === 'revision' || q.kind === 'history')
        return resultPage(tx, q);
      return boardPage(tx, this.index, header(list[0]!), q).data;
    });
  }
}
