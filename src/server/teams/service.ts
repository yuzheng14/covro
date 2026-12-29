import { readiness } from './readiness.js';
import type { InstructionService } from '../instructions.js';
import type { TeamAuthorization, TeamSetup } from '../../shared/team-setup.js';
import type { ManagedQuery } from './store-managed.js';
import type { BrowserQuery } from './store-pages.js';
import type { ApprovalReference } from '../../shared/types.js';
import { changed } from './page-window.js';
import { logContext, withLogContext } from '../../logging/context.js';
import { errorFields } from '../../logging/fields.js';
import { AppError } from '../../shared/errors.js';
import {
  isUserWaiting,
  teamCommandSchema,
  type TeamActor,
  type TeamCommand,
  type TeamDispatch,
  type TeamDispatchCommand,
  type TeamDispatchOutcome,
  type TeamReceipt,
  type TeamResultRevision,
  type TeamsSnapshot,
  type TeamsStatus,
} from '../../shared/teams.js';
import type { TeamSession, TeamSessions } from './sessions.js';
import type { TeamRepository } from './store.js';
import {
  assignmentMessage,
  unsettled,
  type TeamCaller as Caller,
  type TeamTransport,
  type TeamDelivery,
} from './dispatch.js';

function forbidden(): never {
  throw new AppError('TEAM_FORBIDDEN', 'Teams access denied.', 403);
}

// Bound concurrent Codex lookups and file handles even for long revision histories.
async function each<T>(items: Iterable<T>, work: (item: T) => Promise<void>) {
  const iterator = items[Symbol.iterator]();
  async function worker() {
    for (let next = iterator.next(); !next.done; next = iterator.next()) await work(next.value);
  }
  await Promise.all(Array.from({ length: 8 }, worker));
}

export class TeamService {
  private readonly authorizations = new Map<string, TeamAuthorization | symbol>();
  private stopped = false;
  private generation = 0;
  private readonly sending = new Set<string>();

  constructor(
    private readonly store: TeamRepository,
    private readonly sessions: TeamSessions,
    private readonly issued: (caller: Extract<Caller, { kind: 'agent' }>) => boolean,
    private readonly assertWritable: () => void,
    private readonly transport: TeamTransport,
    private readonly instructions: Pick<InstructionService, 'effective'>,
  ) {}

  close() {
    this.stopped = true;
  }

  private assertOpen() {
    if (this.stopped) throw new AppError('GATEWAY_STOPPING', 'Gateway is stopping', 503);
  }

  status(threadId?: string): TeamsStatus {
    this.assertOpen();
    return this.store.status(threadId);
  }

  reviews(caller: Caller, teamId: string, history = false) {
    const { actor } = this.request(caller);
    if (actor.kind !== 'user') forbidden();
    return this.store.reviews(teamId, history);
  }

  // Ephemeral editing signal only. No draft, keystroke or client timer is stored.
  private readonly inputUntil = new Map<string, number>();
  noteInput(caller: Caller, threadId: string) {
    const { actor } = this.request(caller);
    if (actor.kind !== 'user') forbidden();
    if (!this.status(threadId).inbox) return;
    const now = performance.now();
    for (const [id, end] of this.inputUntil) if (end <= now) this.inputUntil.delete(id);
    this.inputUntil.set(threadId, now + 5000);
  }
  editing(threadId: string) {
    return (this.inputUntil.get(threadId) ?? 0) > performance.now();
  }

  private request(caller: Caller, write = false) {
    const generation = this.generation;
    const actor: TeamActor =
      caller.kind === 'user' ? { kind: 'user' } : { kind: 'agent', threadId: caller.threadId };
    if (caller.kind === 'agent' && !this.issued(caller)) forbidden();
    const verify =
      caller.kind === 'agent'
        ? caller.assertCurrent.bind(undefined, caller.threadId)
        : caller.assertCurrent;
    const check = () => {
      this.assertOpen();
      if (write) this.assertWritable();
      verify?.();
      if (generation !== this.generation) changed();
    };
    check();
    return { actor, check };
  }

  private async directory(ids: Set<string>, check: () => void) {
    const directory = new Map<string, TeamSession>();
    await each(ids, async (id) => {
      check();
      const session = await this.sessions.resolve(id);
      if (session) directory.set(id, session);
    });
    check();
    return directory;
  }

  private authorization(threadId: string) {
    const current = this.authorizations.get(threadId);
    if (typeof current === 'symbol') return null;
    if (current && current.expiresAt > Date.now()) return current;
    this.authorizations.delete(threadId);
    return null;
  }

  async authorizeCreation(
    caller: Extract<Caller, { kind: 'user' }>,
    input: { threadId: string; projectId: string; name: string | null },
  ) {
    const { actor, check } = this.request(caller, true);
    if (actor.kind !== 'user') forbidden();
    if (!this.status().enabled) throw new AppError('TEAMS_DISABLED', 'Teams is disabled.', 403);
    const { threadId, projectId, name } = input;
    if (name !== null) {
      // Revocation or a newer grant must win even if session ownership
      // takes longer to verify for this request.
      const pending = Symbol();
      this.authorizations.set(threadId, pending);
      try {
        const session = await this.sessions.resolve(threadId);
        check();
        if (this.authorizations.get(threadId) !== pending) changed();
        if (!session?.current() || session.member.projectId !== projectId) forbidden();
        for (const id of this.authorizations.keys()) this.authorization(id);
        this.authorizations.set(threadId, { name, projectId, expiresAt: Date.now() + 600000 });
      } finally {
        if (this.authorizations.get(threadId) === pending) this.authorizations.delete(threadId);
      }
    } else this.authorizations.delete(threadId);
    this.transport.logger.info('teams.authorization_changed', {
      threadId,
      state: name === null ? 'revoked' : 'granted',
    });
    return { authorization: this.authorization(threadId) };
  }

  async setup(caller: Extract<Caller, { kind: 'user' }>, threadId: string): Promise<TeamSetup> {
    const { actor, check } = this.request(caller);
    if (actor.kind !== 'user') forbidden();
    const snapshot = this.store.setup(threadId);
    const { enabled, teams } = await this.resolvePage(snapshot, actor, check, threadId);
    check();
    if (this.store.version() !== snapshot.version) changed();
    this.attachReadiness(teams);
    return { enabled, teams, authorization: enabled ? this.authorization(threadId) : null };
  }

  requireLeader(caller: Extract<Caller, { kind: 'agent' }>, teamId: string, projectId?: string) {
    this.request(caller, true);
    const team = this.store.memberships(caller.threadId, teamId).teams[0];
    if (
      team?.leaderThreadId !== caller.threadId ||
      (projectId &&
        !team.members.some((m) => m.threadId === caller.threadId && m.projectId === projectId))
    )
      forbidden();
    return team;
  }

  async memberReadiness(
    caller: Extract<Caller, { kind: 'agent' }>,
    teamId: string,
    threadId: string,
  ) {
    const { check } = this.request(caller);
    const target = await this.sessions.resolve(threadId);
    check();
    const team = this.requireLeader(caller, teamId);
    if (
      !target?.current() ||
      !team.members.some((m) => m.threadId === threadId && m.projectId === target.member.projectId)
    )
      return { state: 'unavailable' } as const;
    return readiness(this.instructions, team, target.member);
  }

  private attachReadiness(teams: TeamsSnapshot['teams']) {
    // The live directory reuses an identity across teams, but duties are scoped.
    for (const team of teams)
      team.members = team.members.map((member) => ({
        ...member,
        readiness: readiness(this.instructions, team, member),
      }));
  }

  async memberships(caller: Extract<Caller, { kind: 'agent' }>, teamId?: string) {
    const { actor, check } = this.request(caller);
    const snapshot = this.store.memberships(caller.threadId, teamId);
    if (teamId && !snapshot.teams.length) forbidden();
    const { teams } = await this.resolvePage(snapshot, actor, check);
    check();
    if (this.store.version() !== snapshot.version) changed();
    if (teamId && teams[0]?.leaderThreadId === caller.threadId) this.attachReadiness(teams);
    return teams;
  }

  async read(caller: Caller, leaderThreadId?: string): Promise<TeamsSnapshot> {
    const { actor, check } = this.request(caller);
    // The store scopes membership, tasks, revisions and counts before any lookups.
    if (leaderThreadId && actor.kind !== 'user') forbidden();
    const snapshot = this.store.read(actor, leaderThreadId);
    return this.resolvePage(snapshot, actor, check, leaderThreadId);
  }

  async managedPage(caller: Extract<Caller, { kind: 'agent' }>, query: ManagedQuery) {
    const { actor, check } = this.request(caller);
    const page = this.store.managedPage(caller.threadId, query);
    const result = await this.resolvePage(page, actor, check);
    check();
    if (this.store.version() !== page.version) changed();
    return result;
  }

  async browserPage(
    caller: Extract<Caller, { kind: 'user' }>,
    q: BrowserQuery,
    approvals: (members: ReadonlyMap<string, string | null>) => ApprovalReference[],
  ) {
    const { actor, check } = this.request(caller);
    const scope = this.store.pages.roster(q);
    const leader = 'leaderThreadId' in q ? q.leaderThreadId : undefined;
    const { version, teams } = scope;
    const directory = await this.directory(
      new Set(teams.flatMap((t) => t.members.map((m) => m.threadId))),
      check,
    );
    this.verifyPage(scope, actor, directory, leader);
    const members = new Map<string, string | null>();
    if (q.kind === 'brief')
      for (const team of teams)
        for (const m of team.members)
          if (m.available && m.threadId !== leader) members.set(m.threadId, m.projectId);
    const data = this.store.pages.read(q, teams, version, members.size ? approvals(members) : []);
    // Reuse file and delivery checks for the selected bodies only. No
    // background dispatch inspection, filesystem probes or reads on a list.
    if ('task' in data) teams[0]!.tasks.push(data.task);
    if ('result' in data) teams[0]!.results.push(data.result);
    const revisions =
      'revision' in data
        ? [data.revision]
        : q.kind === 'history' && 'items' in data
          ? (data.items as TeamResultRevision[])
          : [];
    if ('task' in data || 'result' in data || revisions.length)
      await this.resolvePage(scope, actor, check, leader, directory, revisions);
    check();
    if (this.store.version() !== version) changed();
    return { ...data, version };
  }

  private async resolvePage<T extends TeamsSnapshot>(
    snapshot: T,
    actor: TeamActor,
    check: () => void,
    leaderThreadId?: string,
    existing?: Map<string, TeamSession>,
    revisions: TeamResultRevision[] = [],
  ): Promise<T> {
    if (!snapshot.enabled) return snapshot;
    const ids = new Set(snapshot.teams.flatMap((team) => team.members.map((m) => m.threadId)));
    if (actor.kind === 'agent') ids.add(actor.threadId);
    const directory = existing ?? (await this.directory(ids, check));
    const files = await this.checkFiles(snapshot, actor, directory, check, revisions);

    const deliveries = new Map<TeamDispatch, TeamSession>();
    for (const team of snapshot.teams) {
      for (const task of team.tasks) {
        const d = task.dispatch;
        if (!d || d.assigneeThreadId !== task.assigneeThreadId || !unsettled(d)) continue;
        const session = directory.get(d.assigneeThreadId);
        if (
          session &&
          team.members.some(
            (m) => m.threadId === d.assigneeThreadId && m.projectId === session.member.projectId,
          )
        )
          deliveries.set(d, session);
      }
    }
    const observed = new Map<TeamDispatch, TeamDispatchOutcome>();
    await each(deliveries, async ([dispatch, session]) => {
      check();
      if (this.store.version() !== snapshot.version) changed();
      observed.set(dispatch, await this.inspect(dispatch, session));
    });

    // The store's version covers membership, assignments, revisions and read state.
    // Do not return a formerly authorized snapshot if it changed during I/O.
    check();
    this.verifyPage(snapshot, actor, directory, leaderThreadId);
    for (const [dispatch, outcome] of observed)
      if (directory.has(dispatch.assigneeThreadId)) Object.assign(dispatch, outcome);
    for (const [revision, valid] of files) {
      if (!directory.has(revision.source.threadId) || !valid()) {
        delete revision.filePath;
        Object.assign(revision, { fileUnavailable: true });
      }
    }
    return snapshot;
  }

  private verifyPage(
    snapshot: TeamsSnapshot,
    actor: TeamActor,
    directory: Map<string, TeamSession>,
    leaderThreadId?: string,
  ) {
    if (this.store.version() !== snapshot.version) changed();
    for (const [id, session] of directory) if (!session.current()) directory.delete(id);
    if (actor.kind === 'agent' && !directory.has(actor.threadId)) forbidden();
    for (const team of snapshot.teams) {
      team.members = team.members.map(({ threadId, projectId }) => {
        const live = directory.get(threadId)?.member;
        if (live?.projectId === projectId) return live;
        if (actor.kind === 'agent' && threadId === actor.threadId) forbidden();
        return { threadId, projectId, title: '', available: false };
      });
    }
    if (snapshot.reviewReadyTaskIds) {
      const assigned = new Set<string>();
      for (const team of snapshot.teams) {
        const live = new Set(
          team.members.filter((member) => member.available).map((m) => m.threadId),
        );
        for (const task of team.tasks)
          if (task.assigneeThreadId && live.has(task.assigneeThreadId)) assigned.add(task.id);
      }
      snapshot.reviewReadyTaskIds = snapshot.reviewReadyTaskIds.filter((id) => assigned.has(id));
    }
    if (
      leaderThreadId &&
      snapshot.teams.some(
        (t) =>
          t.leaderThreadId !== leaderThreadId ||
          !t.members.some((m) => m.threadId === leaderThreadId && m.available),
      )
    )
      forbidden();
  }

  private async checkFiles(
    snapshot: TeamsSnapshot,
    actor: TeamActor,
    directory: Map<string, TeamSession>,
    check: () => void,
    revisions: TeamResultRevision[],
  ) {
    const files = new Map<TeamResultRevision, TeamSession | undefined>();
    for (const team of snapshot.teams) {
      for (const revision of [
        ...revisions,
        ...team.results.flatMap((result) => [result, ...result.history]),
      ]) {
        if (!revision.filePath) continue;
        const { threadId, projectId } = revision.source;
        const source = directory.get(threadId);
        const allowed =
          (actor.kind === 'user' || actor.threadId === threadId) &&
          source?.member.projectId === projectId &&
          team.members.some((m) => m.threadId === threadId && m.projectId === projectId);
        files.set(revision, allowed ? source : undefined);
      }
    }
    const verified = new Map<TeamResultRevision, () => boolean>();
    await each(files, async ([revision, session]) => {
      check();
      verified.set(revision, session ? await session.file(revision.filePath!) : () => false);
    });
    return verified;
  }

  /** Both snapshot refresh and request-key replay are strictly observational. */
  private async inspect(
    dispatch: TeamDispatch,
    session: TeamSession,
  ): Promise<TeamDispatchOutcome> {
    if (!unsettled(dispatch) || this.sending.has(dispatch.operationId)) return dispatch;
    const evidence = this.transport.receipt(dispatch);
    if (!evidence) return { status: 'unknown' };
    if (evidence.turnId && dispatch.turnId && evidence.turnId !== dispatch.turnId)
      return { status: 'unknown' };
    if (evidence.status === 'delivered' || evidence.status === 'failed') return evidence;
    const turnId = evidence.turnId ?? dispatch.turnId;
    const found = await session.findDelivery(dispatch.operationId, turnId);
    if (found) return { status: 'delivered', turnId: found };
    return { status: evidence.status === 'queued' ? 'queued' : 'unknown', turnId };
  }

  private verifyAssignment(
    teamId: string,
    member: TeamSession['member'],
    expected: string | undefined,
    managed: boolean,
  ) {
    const team = this.store.memberships(member.threadId, teamId).teams[0];
    if (
      !team ||
      !team.members.some((m) => m.threadId === member.threadId && m.projectId === member.projectId)
    )
      forbidden();
    const pending = this.transport.pendingTeam(member.threadId);
    const role = team.memberRoles?.find((r) => r.threadId === member.threadId);
    // Existing teams without assigned duties can still use their original handoffs.
    if (!pending && !role && !expected) return { team };
    const state = readiness(this.instructions, team, member);
    if (
      state.state !== 'ready' ||
      (pending && pending !== teamId) ||
      (managed && pending && !expected) ||
      (expected && state.revision !== expected)
    ) {
      this.transport.logger.warn('teams.member_blocked', {
        threadId: member.threadId,
        reason:
          state.state !== 'ready'
            ? state.state
            : pending && pending !== teamId
              ? 'wrong_team'
              : !expected
                ? 'revision_required'
                : 'revision_changed',
      });
      throw new AppError(
        'TEAM_MEMBER_NOT_READY',
        'Check team membership, role and the current instruction revision.',
        409,
      );
    }
    return { team, revision: state.revision };
  }

  private async dispatch(
    caller: Caller,
    actor: TeamActor,
    command: TeamDispatchCommand,
    check: () => void,
  ) {
    const { teamId, taskId } = command;
    const team = this.store.read(actor).teams.find((t) => t.id === teamId);
    if (actor.kind === 'agent' && team?.leaderThreadId !== actor.threadId) forbidden();
    const task = team?.tasks.find((t) => t.id === taskId);
    if (!task) throw new AppError('TEAM_NOT_FOUND', 'Task not found.', 404);
    const target = task.assigneeThreadId;
    if (!target)
      throw new AppError('TEAM_DISPATCH_CONFLICT', 'Assign this task before dispatch.', 409);
    if (actor.kind === 'agent' && target === actor.threadId) forbidden();
    const ids = new Set([target]);
    if (actor.kind === 'agent') ids.add(actor.threadId);
    const directory = await this.directory(ids, check);
    const verify = () => {
      check();
      if (directory.size !== ids.size) forbidden();
      for (const session of directory.values()) if (!session.current()) forbidden();
    };
    verify();
    const members = [...directory.values()].map((session) => session.member);
    const read = () => this.store.readDispatch(actor, command, members);
    const prior = read();
    if (!prior && task.version !== command.expectedVersion) changed();
    const member = directory.get(target)!.member;
    const prepared = prior
      ? undefined
      : this.verifyAssignment(teamId, member, command.instructionRevision, actor.kind === 'agent');
    const reservation = prior ?? this.store.reserveDispatch(actor, command, members);
    const { dispatch, replayed, version } = reservation;
    const { operationId } = dispatch;
    if (dispatch.assigneeThreadId !== target) changed();
    if (prior || replayed) {
      const evidence = await this.inspect(dispatch, directory.get(target)!);
      verify();
      const latest = read();
      if (!latest || latest.dispatch.operationId !== operationId) changed();
      if (unsettled(latest.dispatch) && latest.version === version)
        Object.assign(latest.dispatch, evidence);
      return { ...latest, replayed: true };
    }

    // Called inside OperationStore.dispatch after the last asynchronous
    // lookup. A reservation may have changed while acquiring the writer.
    const reservedAt = this.status().version;
    const assertCurrent = () => {
      verify();
      const latest = this.verifyAssignment(
        teamId,
        member,
        prepared?.revision,
        actor.kind === 'agent',
      );
      if (latest.revision !== prepared?.revision) changed();
      const current = read();
      if (
        current?.dispatch.operationId !== operationId ||
        current.version !== version ||
        current.dispatch.status !== 'pending'
      )
        changed();
      if (this.status().version !== reservedAt) {
        // An upstream evidence withdrawal can change eligibility independently
        // of the task's own version.
        const fresh = this.store
          .read(actor)
          .teams.find((t) => t.id === teamId)
          ?.tasks.find((t) => t.id === taskId);
        if (
          fresh?.version !== version ||
          fresh.unmetDependencies?.length ||
          fresh.deferredUntil ||
          fresh.status !== 'assigned'
        )
          changed();
      }
    };
    const outcome = await this.deliver({
      caller,
      dispatch,
      message: assignmentMessage(teamId, task, prepared?.revision ? prepared.team : undefined),
      assertCurrent,
    });
    verify();
    return this.store.finishDispatch(actor, command, members, outcome);
  }

  private async deliver(delivery: TeamDelivery): Promise<TeamDispatchOutcome> {
    const { caller, dispatch, assertCurrent } = delivery;
    const { operationId } = dispatch;
    const context = {
      operationId,
      threadId: dispatch.assigneeThreadId,
      ...(caller.kind === 'agent' ? { sourceThreadId: caller.threadId } : {}),
    };
    const log = this.transport.logger.child({ ...logContext(), ...context });
    const start = performance.now();
    this.sending.add(operationId);
    log.info('teams.dispatch_started', { kind: caller.kind });
    let outcome: TeamDispatchOutcome;
    try {
      assertCurrent();
      outcome = await withLogContext(context, () => this.transport.send(delivery));
    } catch (error) {
      outcome = this.transport.receipt(dispatch) ?? {
        status: error instanceof AppError ? 'failed' : 'unknown',
      };
      log.warn('teams.dispatch_interrupted', { ...errorFields(error), state: outcome.status });
    } finally {
      this.sending.delete(operationId);
    }
    const fields = {
      outcome: outcome.status,
      turnId: outcome.turnId,
      durationMs: Math.round(performance.now() - start),
    };
    log[outcome.status === 'delivered' || outcome.status === 'queued' ? 'info' : 'warn'](
      'teams.dispatch_finished',
      fields,
    );
    return outcome;
  }

  async execute(caller: Caller, input: TeamCommand): Promise<TeamReceipt> {
    const { actor, check } = this.request(caller, true);
    const command = teamCommandSchema.parse(input);
    const before = this.status();
    if (command.type === 'setEnabled') {
      if (actor.kind !== 'user') forbidden();
      const receipt = this.store.execute(actor, command);
      if (!receipt.replayed && before.enabled !== command.enabled) {
        this.generation++;
        this.authorizations.clear();
      }
      return receipt;
    }
    if (!before.enabled) throw new AppError('TEAMS_DISABLED', 'Teams is disabled.', 403);

    if (command.type === 'changeMember') {
      if (actor.kind !== 'agent') forbidden();
      const team = this.store.memberships(actor.threadId, command.teamId).teams[0];
      if (team?.leaderThreadId !== actor.threadId) forbidden();
      const ids = new Set([actor.threadId]);
      if (command.action !== 'remove') ids.add(command.threadId);
      const directory = await this.directory(ids, check);
      check();
      const members = [...directory.values()].map((session) => {
        if (!session.current()) forbidden();
        return session.member;
      });
      return this.store.execute(actor, command, members);
    }
    if (command.type === 'createManagedTeam') {
      if (actor.kind !== 'agent' || caller.kind !== 'agent') forbidden();
      const session = await this.sessions.resolve(actor.threadId);
      check();
      if (!session?.current() || session.member.projectId !== command.projectId) forbidden();
      const receipt = this.store.execute(actor, command, [session.member], {
        turnId: caller.turnId,
        authorization: this.authorization(actor.threadId),
      });
      if (!receipt.replayed) this.authorizations.delete(actor.threadId);
      return receipt;
    }

    if (command.type === 'dispatchTask') return this.dispatch(caller, actor, command, check);

    const ids = new Set<string>();
    if (actor.kind === 'agent') {
      // Reject attempts to route member input to the user before any lookups.
      // The store checks the live role and decision history again at commit.
      const leaderOnly =
        command.type === 'handleInbox' ||
        command.type === 'setResultAudience' ||
        command.type === 'setWaitingAudience' ||
        command.type === 'decideTask' ||
        (command.type === 'publishResult' && command.audience === 'user') ||
        (command.type === 'updateTask' &&
          (isUserWaiting(command.waiting) || command.finalResult !== undefined));
      if (leaderOnly) {
        const team = this.store.read(actor).teams.find((t) => t.id === command.teamId);
        if (team?.leaderThreadId !== actor.threadId) forbidden();
      } else if (
        !['createTask', 'updateTask', 'publishResult', 'submitRequest'].includes(command.type)
      )
        forbidden();
      ids.add(actor.threadId);
    }
    if (command.type === 'createTeam' || command.type === 'updateTeam') {
      ids.add(command.leaderThreadId);
      for (const id of command.memberThreadIds) ids.add(id);
      if (command.memberRoles?.some((role) => !ids.has(role.threadId)))
        throw new AppError('TEAM_INVALID', 'Roles require current team members.', 400);
    }
    if ('assigneeThreadId' in command && command.assigneeThreadId) {
      const target = command.assigneeThreadId;
      // Do not let an agent use a proposed assignment as a directory probe.
      if (actor.kind === 'agent') {
        const team = this.store.read(actor).teams.find((t) => t.id === command.teamId);
        const selfSubtask =
          command.type === 'createTask' &&
          target === actor.threadId &&
          team?.tasks.some(
            (task) => task.id === command.parentTaskId && task.assigneeThreadId === actor.threadId,
          );
        if (
          !selfSubtask &&
          (team?.leaderThreadId !== actor.threadId ||
            !team.members.some((m) => m.threadId === target))
        )
          forbidden();
      }
      ids.add(target);
    }
    const source =
      command.type === 'updateTask'
        ? command.waiting?.source
        : 'source' in command
          ? command.source
          : undefined;
    if (source) {
      if (actor.kind === 'agent' && source.threadId !== actor.threadId) forbidden();
      ids.add(source.threadId);
    }
    // Capture the verified reporting turn before I/O, outside the command digest.
    // The managed call ID identifies only the tool invocation.
    const anchor =
      caller.kind === 'agent' &&
      (command.type === 'submitRequest' ||
        (command.type === 'updateTask' && command.waiting && !source))
        ? { turnId: caller.turnId }
        : undefined;
    const directory = await this.directory(ids, check);
    if (directory.size !== ids.size) forbidden();
    if (source && directory.get(source.threadId)?.member.projectId !== source.projectId)
      forbidden();
    // A user-supplied file needs an explicit origin. Agents publish from their own session.
    if (command.type === 'publishResult' && command.filePath) {
      const threadId = actor.kind === 'agent' ? actor.threadId : source?.threadId;
      if (!threadId) forbidden();
      const file = await directory.get(threadId)!.file(command.filePath);
      check();
      if (!file()) throw new AppError('TEAM_FILE_UNAVAILABLE', 'Result file is unavailable.', 403);
    }

    // Authorize again inside the same synchronous transaction as the receipt.
    check();
    const members = [...directory.values()].map((session) => {
      if (!session.current()) forbidden();
      return session.member;
    });
    if (command.type === 'createTask' && command.assigneeThreadId) {
      const member = directory.get(command.assigneeThreadId)!.member;
      // Only new mutations need preparation. An existing key remains an
      // observational receipt even when the effective instructions changed.
      return this.store.execute(actor, command, members, {
        verifyAssignment: () =>
          this.verifyAssignment(
            command.teamId,
            member,
            command.instructionRevision,
            actor.kind === 'agent',
          ),
      });
    }
    return this.store.execute(actor, command, members, anchor);
  }
}
