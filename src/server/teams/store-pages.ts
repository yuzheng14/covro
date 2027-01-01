import { and, eq } from 'drizzle-orm';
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
