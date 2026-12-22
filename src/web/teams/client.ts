import type { TeamCommand, TeamReceipt, TeamsSnapshot, TeamsStatus } from '../../shared/teams';
import type { ApprovalReference } from '../../shared/types';
import { HttpError, request, workspaceReadTimeout } from '../lib/api';

// This field only exists on authenticated leader briefing responses.
export type BriefingSnapshot = TeamsSnapshot & { approvals?: ApprovalReference[] };

interface TeamsState {
  status?: TeamsStatus;
  snapshot?: BriefingSnapshot;
  open?: boolean;
  inbox?: string;
  saving?: boolean;
  saveFailed?: boolean;
  readFailed?: boolean;
}

const path = '/api/teams';

// Only status is read in Workspace. Team data lives in memory for one visit.
// A request that loses ownership (including an aborted fetch that still resolves)
// must not publish its data or schedule the next poll.
export class TeamsClient {
  private state: TeamsState = {};
  private listeners = new Set<() => void>();
  private active = false;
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
    this.publish({ ...this.state, open, inbox, snapshot: undefined });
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
      let { snapshot } = this.state;
      // A retry can replace an RPC without changing the team version or approval count.
      if (
        this.state.open &&
        (force || snapshot?.version !== status.version || (inbox && snapshot?.approvals?.length))
      ) {
        snapshot = await request<BriefingSnapshot>(path + (inbox ? query : ''), undefined, signal);
        if (controller.signal.aborted) return;
        if (!snapshot.enabled) {
          this.invalidate();
          this.publish({ status: { ...status, enabled: false, version: snapshot.version } });
          return;
        }
        // A result may have been published between the two reads.
        status.version = snapshot.version;
        if (inbox) {
          if (!snapshot.teams.length || snapshot.teams.some((t) => t.leaderThreadId !== inbox)) {
            this.invalidate();
            this.publish({ status: { ...status, inbox: undefined } });
            return;
          }
          status.inbox = {
            threadId: inbox,
            unreadCount: snapshot.unreadCount,
            waitingCount: snapshot.waitingCount,
          };
        } else {
          status.unreadCount = snapshot.unreadCount;
          status.waitingCount = snapshot.waitingCount;
        }
      }
      this.publish({ ...this.state, status, snapshot, readFailed: false });
      return snapshot;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof HttpError && [401, 403, 404].includes(error.status)) {
        this.invalidate();
        this.publish({ readFailed: true });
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
