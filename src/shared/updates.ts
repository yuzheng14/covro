import type {
  CodexCompatibility,
  CodexCompatibilityManifest,
  CodexUpdateConfirmation,
} from './codex-compatibility.js';
import type { CodexTarget } from './codex-identity.js';
export const releaseChannels = ['stable', 'beta', 'dev'] as const;
export type ReleaseChannel = (typeof releaseChannels)[number];
export interface UpdateSettings {
  channel: ReleaseChannel;
  automatic: boolean;
}
export type UpdatePhase =
  | 'installing'
  | 'waiting'
  | 'stopping'
  | 'verifying'
  | 'succeeded'
  | 'rolledBack'
  | 'failed'
  | 'cancelled';
export interface RuntimeIdentity {
  node: string;
  nodeVersion: string;
  root: string;
  entry: string;
  npm?: string;
  npmVersion?: string;
  globalRoot?: string;
}
export interface UpdateRun {
  id: string;
  from: string;
  target: string;
  /** Subscribed channel after activation, independent of the candidate's source. */
  channel: ReleaseChannel;
  /** Optional for update records created by older versions. */
  sourceChannel?: ReleaseChannel;
  commit?: string;
  phase: UpdatePhase;
  message: string;
  startedAt: number;
  updatedAt: number;
  committed?: boolean;
  /** Only channel-following automatic plans can change before installation. */
  automatic?: {
    revision: string;
    /** A different restart CLI may have invalidated the plan before installation. */
    pausedCodexVersion?: string;
  };
  transactionStartedAt?: number;
  candidate?: UpdateStatus['available'];
  runtime?: { from: RuntimeIdentity; target: RuntimeIdentity; actual?: RuntimeIdentity };
  codex?: {
    version: string;
    manifest: CodexCompatibilityManifest;
    confirmedUnverified: boolean;
    target?: CodexTarget;
  };
}
export interface UpdateStatus {
  version: string;
  commit?: string;
  source: 'npm';
  codex: CodexCompatibility;
  settings: UpdateSettings;
  available?: {
    version: string;
    requestedChannel: ReleaseChannel;
    /** Actual npm source of the selected version. */
    channel: ReleaseChannel;
    commit?: string;
    /** Manual runtime migration can preserve an installation newer than the registry. */
    preinstalled?: boolean;
    downgrade: boolean;
    codex: CodexCompatibility;
    codexTarget?: CodexTarget;
    codexError?: string;
  };
  /** Independently verified for the subscribed channel, never used for manual confirmation. */
  automaticTarget?: UpdateStatus['available'];
  automaticError?: string;
  checkedAt?: number;
  checkError?: string;
  supported: boolean;
  unsupportedReason?: string;
  run?: UpdateRun;
  runtime?: {
    current: RuntimeIdentity;
    target?: RuntimeIdentity;
    migration: boolean;
    error?: string;
  };
}
export const updateActive = (run?: UpdateRun) =>
  Boolean(run && ['installing', 'waiting', 'stopping', 'verifying'].includes(run.phase));
export const automaticUpdateWaiting = (run?: UpdateRun) =>
  Boolean(run?.phase === 'waiting' && run.automatic && !run.transactionStartedAt);
export const updateCanCheck = (run?: UpdateRun) =>
  !updateActive(run) || automaticUpdateWaiting(run);
export interface UpdateController {
  /** In-memory subscription only. Reading status also consults the update journal. */
  readonly subscribedChannel?: ReleaseChannel;
  isPending?(): boolean;
  status(): Promise<UpdateStatus>;
  check(channel?: ReleaseChannel): Promise<UpdateStatus>;
  configure(settings: UpdateSettings): Promise<UpdateStatus>;
  start(input: {
    clientOperationId: string;
    channel?: ReleaseChannel;
    allowDowngrade?: boolean;
    codexConfirmation?: CodexUpdateConfirmation;
  }): Promise<UpdateStatus>;
  cancel?(id: string): Promise<UpdateStatus>;
  close(): void;
}

/** A previous CLI's failure must not suppress a newly verified combination. */
export function automaticRepeat(
  run: UpdateRun | undefined,
  target: NonNullable<UpdateStatus['available']>,
) {
  if (run?.target !== target.version) return false;
  if (!run.automatic || (run.phase !== 'failed' && run.phase !== 'rolledBack')) return true;
  if (run.commit && run.commit !== target.commit) return true;
  if (run.sourceChannel && run.sourceChannel !== target.channel) return true;
  const previous =
    run.automatic.pausedCodexVersion ?? run.codex?.version ?? run.candidate?.codex.version;
  // Without a recorded CLI there is no evidence the failed combination changed.
  return !previous || previous === target.codex.version;
}
