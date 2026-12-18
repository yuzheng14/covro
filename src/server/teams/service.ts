import { AppError } from '../../shared/errors.js';
import {
  teamCommandSchema,
  type TeamActor,
  type TeamCommand,
  type TeamReceipt,
  type TeamResultRevision,
  type TeamsSnapshot,
  type TeamsStatus,
} from '../../shared/teams.js';
import type { TeamSession, TeamSessions } from './sessions.js';
import type { TeamRepository } from './store.js';

type Caller =
  | { kind: 'user'; assertCurrent?: () => void }
  | {
      kind: 'agent';
      threadId: string;
      turnId: string;
      callId: string;
      assertCurrent: (threadId: string) => void;
    };

function forbidden(): never {
  throw new AppError('TEAM_FORBIDDEN', 'Teams access denied.', 403);
}

function changed(): never {
  throw new AppError('TEAM_VERSION_CONFLICT', 'Teams changed. Refresh and try again.', 409);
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
  private stopped = false;
  private generation = 0;

  constructor(
    private readonly store: TeamRepository,
    private readonly sessions: TeamSessions,
    private readonly issued: (assertCurrent: (threadId: string) => void) => boolean,
    private readonly assertWritable: () => void,
  ) {}

  close() {
    this.stopped = true;
  }

  private assertOpen() {
    if (this.stopped) throw new AppError('GATEWAY_STOPPING', 'Gateway is stopping', 503);
  }

  status(): TeamsStatus {
    this.assertOpen();
    return this.store.status();
  }

  private request(caller: Caller, write = false) {
    const generation = this.generation;
    const actor: TeamActor =
      caller.kind === 'user' ? { kind: 'user' } : { kind: 'agent', threadId: caller.threadId };
    if (caller.kind === 'agent' && !this.issued(caller.assertCurrent)) forbidden();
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

  async read(caller: Caller): Promise<TeamsSnapshot> {
    const { actor, check } = this.request(caller);
    // The store scopes membership, tasks, revisions and counts before any lookups.
    const snapshot = this.store.read(actor);
    if (!snapshot.enabled) return snapshot;
    const ids = new Set(snapshot.teams.flatMap((team) => team.members.map((m) => m.threadId)));
    if (actor.kind === 'agent') ids.add(actor.threadId);
    const directory = await this.directory(ids, check);
    const files = await this.checkFiles(snapshot, actor, directory, check);

    // The store's version covers membership, assignments, revisions and read state.
    // Do not return a formerly authorized snapshot if it changed during I/O.
    check();
    if (this.status().version !== snapshot.version) changed();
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
    for (const [revision, valid] of files) {
      if (!directory.has(revision.source.threadId) || !valid()) {
        delete revision.filePath;
        Object.assign(revision, { fileUnavailable: true });
      }
    }
    return snapshot;
  }

  private async checkFiles(
    snapshot: TeamsSnapshot,
    actor: TeamActor,
    directory: Map<string, TeamSession>,
    check: () => void,
  ) {
    const files = new Map<TeamResultRevision, TeamSession | undefined>();
    for (const team of snapshot.teams) {
      for (const result of team.results) {
        for (const revision of [result, ...result.history]) {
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
    }
    const verified = new Map<TeamResultRevision, () => boolean>();
    await each(files, async ([revision, session]) => {
      check();
      verified.set(revision, session ? await session.file(revision.filePath!) : () => false);
    });
    return verified;
  }

  async execute(caller: Caller, input: TeamCommand): Promise<TeamReceipt> {
    const { actor, check } = this.request(caller, true);
    const command = teamCommandSchema.parse(input);
    const before = this.status();
    if (command.type === 'setEnabled') {
      if (actor.kind !== 'user') forbidden();
      const receipt = this.store.execute(actor, command);
      if (!receipt.replayed && before.enabled !== command.enabled) this.generation++;
      return receipt;
    }
    if (!before.enabled) throw new AppError('TEAMS_DISABLED', 'Teams is disabled.', 403);

    const ids = new Set<string>();
    if (actor.kind === 'agent') {
      if (!['createTask', 'updateTask', 'publishResult'].includes(command.type)) forbidden();
      ids.add(actor.threadId);
    }
    if (command.type === 'createTeam' || command.type === 'updateTeam') {
      ids.add(command.leaderThreadId);
      for (const id of command.memberThreadIds) ids.add(id);
    }
    if ('assigneeThreadId' in command && command.assigneeThreadId) {
      const target = command.assigneeThreadId;
      // Do not let an agent use a proposed assignment as a directory probe.
      if (actor.kind === 'agent') {
        const team = this.store.read(actor).teams.find((t) => t.id === command.teamId);
        if (
          team?.leaderThreadId !== actor.threadId ||
          !team.members.some((m) => m.threadId === target)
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
      caller.kind === 'agent' && command.type === 'updateTask' && command.waiting && !source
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
    return this.store.execute(actor, command, members, anchor);
  }
}
