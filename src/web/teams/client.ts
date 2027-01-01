import type {
  TeamOverview,
  TeamPageKind,
  TeamPageRequests,
  TeamPageResponse,
  TeamRequestReference,
} from '../../shared/team-pages';
import { localDay } from './followups';
import { TeamReader } from './page-reader';
import type {
  Team,
  TeamCommand,
  TeamReceipt,
  TeamsSnapshot,
  TeamsStatus,
} from '../../shared/teams';
import type { ApprovalReference } from '../../shared/types';
import { HttpError, request, workspaceReadTimeout } from '../lib/api';

// These fields only exist on authenticated leader briefing responses.
export type BriefingSnapshot = TeamsSnapshot & {
  approvals?: ApprovalReference[];
  requests?: TeamRequestReference[];
  total?: number;
};

interface TeamsState {
  status?: TeamsStatus;
  snapshot?: BriefingSnapshot;
  overview?: TeamOverview;
  reader?: TeamReader;
  nextCursor?: string;
  loadingMore?: boolean;
  moreFailed?: boolean;
  refreshed?: boolean;
  open?: boolean;
  inbox?: string;
  saving?: boolean;
  saveFailed?: boolean;
  readFailed?: boolean;
}

const path = '/api/teams';

// A label for an approval may precede its question by several pages.
// Keep the dispatch match when the full question arrives, and never let
// a label-only row replace a decision. A first-page poll can overlap append.
function mergeBrief(previous: Team[], incoming: Team[]) {
  const merged = new Map(previous.map((team) => [team.id, team]));
  for (const team of incoming) {
    const prev = merged.get(team.id);
    if (!prev) {
      merged.set(team.id, team);
      continue;
    }
    const tasks = new Map(prev.tasks.map((task) => [task.id, task]));
    for (const task of team.tasks) {
      const old = tasks.get(task.id);
      const row = old && !task.waiting && !task.decisionPending ? old : task;
      tasks.set(task.id, { ...row, dispatch: task.dispatch ?? old?.dispatch });
    }
    const results = new Map([...prev.results, ...team.results].map((row) => [row.id, row]));
    merged.set(team.id, { ...team, tasks: [...tasks.values()], results: [...results.values()] });
  }
  return [...merged.values()];
}

// Only status is read in Workspace. Team data lives in memory for one visit.
// A request that loses ownership (including an aborted fetch that still resolves)
// must not publish its data or schedule the next poll.
export class TeamsClient {
  private state: TeamsState = {};
  private listeners = new Set<() => void>();
  private active = false;
  private selected?: string;
  private day?: string;
  private checked = 0;
  private dirty = false;
  private pages = new AbortController();
  private readers = new Map<string, TeamReader>();
  private resetPages() {
    this.pages.abort();
    this.pages = new AbortController();
    this.readers.clear();
  }
  reader = (teamId: string) => {
    const { inbox, snapshot } = this.state;
    if (!inbox || !snapshot?.teams.some((t) => t.id === teamId))
      throw new Error('Invalid briefing');
    return this.makeReader(teamId, snapshot.version, undefined, inbox);
  };
  private makeReader(teamId: string, version: number, overview?: TeamOverview, inbox?: string) {
    const { signal } = this.pages;
    if (!this.readers.has(teamId)) {
      const read = async <K extends TeamPageKind>(kind: K, query: TeamPageRequests[K]) => {
        signal.throwIfAborted();
        if (inbox && !['result', 'revision', 'history'].includes(kind))
          throw new Error('Invalid scope');
        try {
          const data = await request<TeamPageResponse<K>>(
            path + '/page',
            { ...query, kind, teamId, version, today: localDay(new Date()), leaderThreadId: inbox },
            AbortSignal.any([signal, AbortSignal.timeout(workspaceReadTimeout)]),
          );
          signal.throwIfAborted();
          if (data.version !== version)
            throw new HttpError(409, { code: 'TEAM_VERSION_CONFLICT', message: 'Conflict' });
          return data;
        } catch (error) {
          if (!signal.aborted) this.handlePageError(error);
          throw error;
        }
      };
      this.readers.set(teamId, new TeamReader(read, overview?.roots, inbox));
    }
    return this.readers.get(teamId)!;
  }
  private handlePageError(error: unknown) {
    if (!(error instanceof HttpError)) return;
    if ([401, 403].includes(error.status)) {
      this.cancelRead();
      this.invalidate();
      this.publish({ readFailed: true });
      void this.refresh();
    } else if (error.status === 409) {
      this.resetPages();
      this.dirty = true;
      this.publish({ ...this.state, refreshed: true, loadingMore: false });
      void this.refresh();
    }
  }
  choose = (teamId: string) => {
    if (this.state.inbox || !this.state.open || teamId === this.selected) return;
    this.selected = teamId;
    this.cancelRead();
    this.invalidate();
    this.publish({ ...this.state, reader: undefined, refreshed: false });
    void this.refresh();
  };
  moreBrief = async () => {
    const { inbox, snapshot, nextCursor, loadingMore } = this.state;
    if (!inbox || !snapshot || !nextCursor || loadingMore) return;
    const { signal } = this.pages;
    this.publish({ ...this.state, loadingMore: true, moreFailed: false });
    try {
      const next = await request<TeamPageResponse<'brief'>>(
        path + '/page',
        { kind: 'brief', leaderThreadId: inbox, version: snapshot.version, cursor: nextCursor },
        AbortSignal.any([signal, AbortSignal.timeout(workspaceReadTimeout)]),
      );
      if (signal.aborted) return;
      if (next.version !== snapshot.version || next.teams.some((t) => t.leaderThreadId !== inbox)) {
        this.invalidate();
        this.publish({ status: this.state.status });
        return;
      }
      this.publish({
        ...this.state,
        loadingMore: false,
        nextCursor: next.nextCursor,
        snapshot: {
          // Only the first page owns live requests. A later page can finish
          // after a newer poll, even when the Teams version did not advance.
          ...this.state.snapshot!,
          teams: mergeBrief(this.state.snapshot!.teams, next.teams),
        },
      });
    } catch (error) {
      if (signal.aborted) return;
      this.handlePageError(error);
      if (!signal.aborted) this.publish({ ...this.state, loadingMore: false, moreFailed: true });
    }
  };
  private threadId?: string;
  private visible = false;
  private timer?: ReturnType<typeof setTimeout>;
  private read?: AbortController;
  private session = new AbortController();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = () => this.state;
  private publish(next: TeamsState) {
    this.state = next;
    this.listeners.forEach((notify) => notify());
  }
  private cancelRead() {
    clearTimeout(this.timer);
    this.read?.abort();
    this.read = undefined;
  }
  private invalidate() {
    this.resetPages();
    this.session.abort();
    this.session = new AbortController();
  }
  stop = () => {
    this.active = false;
    this.cancelRead();
    this.invalidate();
    this.publish({});
  };
  resume = () => {
    this.active = true;
    this.visible = document.visibilityState === 'visible';
    if (this.visible) void this.refresh();
    else this.cancelRead();
  };
  select = (threadId?: string) => {
    if (this.threadId === threadId) return;
    this.threadId = threadId;
    if (this.state.open && !this.state.inbox) return;
    this.cancelRead();
    if (this.state.inbox) this.invalidate();
    const status = this.state.status;
    this.publish({
      ...this.state,
      status: status && { ...status, inbox: undefined },
      inbox: undefined,
      open: false,
      snapshot: undefined,
    });
    if (status?.enabled !== false) void this.refresh();
  };
  visit = (open: boolean, inbox?: string) => {
    if (inbox && (!open || inbox !== this.threadId || inbox !== this.state.status?.inbox?.threadId))
      return;
    if (open && !this.state.status?.enabled) return;
    this.cancelRead();
    this.invalidate();
    this.selected = undefined;
    this.publish({ status: this.state.status, open, inbox });
    void this.refresh();
  };

  refresh = async (force = true) => {
    if (!this.active || !this.visible || this.state.saving) return;
    this.cancelRead();
    const controller = new AbortController();
    this.read = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]);
    try {
      const query = this.threadId ? '?leaderThreadId=' + encodeURIComponent(this.threadId) : '';
      const status = await request<TeamsStatus>(path + '/status' + query, undefined, signal);
      if (controller.signal.aborted) return;
      if (!status.enabled) {
        this.invalidate();
        this.publish({ status, saveFailed: this.state.saveFailed });
        return;
      }
      const { inbox } = this.state;
      if (inbox && status.inbox?.threadId !== inbox) {
        this.invalidate();
        this.publish({ status });
        return;
      }
      let { snapshot, overview, reader, nextCursor, refreshed, loadingMore, moreFailed } =
        this.state;
      const today = localDay(new Date());
      const changed =
        this.dirty ||
        snapshot?.version !== status.version ||
        this.day !== today ||
        (!inbox && !!overview?.teamId && !reader);
      const due = overview?.counts.deferred && Date.now() - this.checked >= 60000;
      // Native requests can appear or clear without a Teams version change.
      if (this.state.open && (force || changed || due || inbox)) {
        if (changed) this.resetPages();
        if (inbox) {
          const brief = await request<TeamPageResponse<'brief'>>(
            path + '/page',
            { kind: 'brief', leaderThreadId: inbox, today },
            signal,
          );
          if (controller.signal.aborted) return;
          if (!brief.teams.length || brief.teams.some((t) => t.leaderThreadId !== inbox)) {
            this.invalidate();
            this.publish({ status: { ...status, inbox: undefined } });
            return;
          }
          if (snapshot?.version !== brief.version || changed) {
            this.resetPages();
            snapshot = { ...status, ...brief };
            loadingMore = false;
            moreFailed = false;
            nextCursor = brief.nextCursor;
          } else {
            ({ nextCursor, loadingMore, moreFailed } = this.state);
            snapshot = {
              ...snapshot,
              teams: mergeBrief(this.state.snapshot!.teams, brief.teams),
              approvals: brief.approvals,
              requests: brief.requests,
            };
          }
          status.version = brief.version;
        } else {
          const params = new URLSearchParams({ today });
          if (this.selected) params.set('teamId', this.selected);
          const data = await request<TeamOverview>(path + '/overview?' + params, undefined, signal);
          if (controller.signal.aborted) return;
          if (!data.enabled) {
            this.invalidate();
            this.publish({ status: { ...status, enabled: false, version: data.version } });
            return;
          }
          if (this.selected && data.teamId !== this.selected) {
            this.invalidate();
            this.publish({ status });
            return;
          }
          this.selected = data.teamId;
          if (
            changed ||
            data.version !== overview?.version ||
            JSON.stringify(data.teams) !== JSON.stringify(overview.teams) ||
            JSON.stringify(data.counts) !== JSON.stringify(overview.counts)
          ) {
            this.resetPages();
            if (reader?.paged) refreshed = true;
            const next = data.teamId ? this.makeReader(data.teamId, data.version, data) : undefined;
            await next?.resume(reader);
            if (controller.signal.aborted) return;
            reader = next;
          }
          overview = data;
          snapshot = {
            ...data,
            teams: data.teams.map((team) => ({ ...team, tasks: [], results: [] })),
          };
          status.version = data.version;
          status.unreadCount = data.unreadCount;
          status.waitingCount = data.waitingCount;
        }
        this.day = today;
        this.checked = Date.now();
        this.dirty = false;
      }
      this.publish({
        ...this.state,
        status,
        snapshot,
        overview,
        nextCursor,
        reader,
        refreshed,
        loadingMore,
        moreFailed,
        readFailed: false,
      });
      return snapshot;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof HttpError && error.status === 409) {
        this.dirty = true;
        this.publish({ ...this.state, readFailed: true });
        return;
      }
      if (error instanceof HttpError && [401, 403, 404].includes(error.status)) {
        this.invalidate();
        this.publish({ readFailed: true });
      } else if (!this.readers.size) {
        this.publish({
          status: this.state.status,
          open: this.state.open,
          inbox: this.state.inbox,
          readFailed: true,
        });
      } else this.publish({ ...this.state, readFailed: true });
    } finally {
      if (this.read === controller && this.state.status?.enabled)
        this.timer = setTimeout(() => void this.refresh(false), 4000);
    }
  };

  toggle = async (enabled: boolean) => {
    const { status, saving } = this.state;
    if (!this.active || !status || saving || status.enabled === enabled) return;
    this.cancelRead();
    this.invalidate();
    const { signal } = this.session;
    this.publish({ status, saving: true });
    let saveFailed = false;
    try {
      await request<TeamReceipt>(
        path,
        {
          type: 'setEnabled',
          enabled,
          expectedVersion: status.version,
          requestKey: crypto.randomUUID(),
        } satisfies TeamCommand,
        AbortSignal.any([signal, AbortSignal.timeout(workspaceReadTimeout)]),
      );
    } catch {
      saveFailed = true;
    }
    if (signal.aborted) return;
    // Even a lost receipt may mean the instance changed. Confirm before accepting more edits.
    this.publish({ saveFailed });
    await this.refresh();
  };

  command = async (command: TeamCommand) => {
    const { signal } = this.session;
    if (
      !this.active ||
      !this.state.open ||
      !this.state.status?.enabled ||
      command.type === 'setEnabled' ||
      (this.state.inbox &&
        (!('teamId' in command) ||
          !['markRead', 'decideTask', 'dispatchTask', 'setResultAudience'].includes(command.type) ||
          !this.state.snapshot?.teams.some(
            (t) => t.id === command.teamId && t.leaderThreadId === this.threadId,
          )))
    )
      throw new DOMException('Teams unavailable', 'AbortError');
    try {
      const receipt = await request<TeamReceipt>(
        path,
        command,
        AbortSignal.any([signal, AbortSignal.timeout(35000)]),
      );
      signal.throwIfAborted();
      return receipt;
    } finally {
      // Never replay a write. Reconcile even an uncertain outcome by reading.
      if (!signal.aborted) void this.refresh();
    }
  };
}
