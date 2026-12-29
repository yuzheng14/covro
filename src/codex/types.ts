import type { Stats } from 'node:fs';
import type { GlobalDefaultsSnapshot, SaveGlobalDefaultsInput } from '../shared/global-defaults.js';
import type {
  ActionResolution,
  AutoReviewView,
  ItemView,
  RuntimeSettings,
  PendingAction,
  RunStatus,
  Settings,
  ReviewTarget,
  ModelDefaults,
  ModelDefaultsResult,
  SystemInfo,
  ThreadPage,
  ThreadView,
  SessionTokenUsage,
  TurnView,
  TurnErrorMetadata,
} from '../shared/types.js';

export type CodexDiagnostics = Omit<SystemInfo, 'authMode' | 'demo' | 'compatibilityConfirmation'>;
export type CodexEvent =
  | {
      type: 'previewExecution';
      threadId: string;
      itemId: string;
      cwd: string;
      command: string;
      source: string;
    }
  | { type: 'goal'; threadId: string; goal: import('../shared/thread-goal.js').ThreadGoal | null }
  | { type: 'thread'; thread: ThreadView }
  | { type: 'threadSettings'; threadId: string; settings: RuntimeSettings }
  | { type: 'tokenUsage'; threadId: string; usage: SessionTokenUsage }
  | { type: 'threadName'; threadId: string; name?: string }
  | { type: 'threadArchive'; threadId: string; archived: boolean }
  | { type: 'threadStatus'; threadId: string; status: RunStatus }
  | { type: 'turn'; threadId: string; turn: TurnView }
  | ({
      type: 'turnError';
      threadId: string;
      turnId: string;
      message: string;
      willRetry: boolean;
    } & TurnErrorMetadata)
  | { type: 'compactionCompleted'; threadId: string; turnId: string }
  | { type: 'turnProgress'; threadId: string; turnId: string }
  | { type: 'item'; threadId: string; turnId: string; item: ItemView }
  | { type: 'autoReview'; threadId: string; turnId: string; review: AutoReviewView }
  | {
      type: 'delta';
      threadId: string;
      turnId: string;
      itemId: string;
      field: 'text' | 'output';
      delta: string;
      itemType: string;
    }
  | { type: 'diff'; threadId: string; turnId: string; diff: string }
  | { type: 'action'; action: PendingAction }
  | { type: 'actionResolved'; actionId: string }
  | { type: 'runtime'; diagnostics: CodexDiagnostics };
export interface HistoryReadOptions {
  initialSnapshot?: boolean;
  deferOutput?: boolean;
}

export interface ForkHistoryOptions extends HistoryReadOptions {
  /** Cross-project forks resolve target policy first, then revalidate and mark dispatch synchronously. */
  beforeProjectFork?: () => void;
  recentOnly?: boolean;
}

export interface CodexImageOutput {
  home: string;
  userHome: string;
  isCurrent(): boolean;
  directoryMatches(path: string, expected: Stats): Promise<boolean>;
}

/** Native sticky overrides captured from the app-server before a deferred turn. */
export type ToolTurnSettings = Pick<
  import('./generated/v2/TurnStartParams.js').TurnStartParams,
  | 'model'
  | 'effort'
  | 'serviceTier'
  | 'approvalPolicy'
  | 'approvalsReviewer'
  | 'sandboxPolicy'
  | 'summary'
> &
  import('./permissions.js').PermissionSelection &
  import('./collaboration.js').CollaborationProvenance;

export type ToolOutputTurn = Pick<
  import('./generated/v2/TurnStartParams.js').TurnStartParams,
  'turnTrigger' | 'parentTurnId' | 'rootTurnId'
> & {
  toolOutput: import('./generated/v2/TurnToolOutput.js').TurnToolOutput;
  settings?: ToolTurnSettings;
};

export interface CodexClient {
  bindInstructionHooks?(hooks: import('./instruction-hooks.js').InstructionHooks): void;
  imageOutput?(): CodexImageOutput | undefined;
  launchIdentity?(): import('./identity.js').CodexIdentity | undefined;
  refreshAccountUsage?(): Promise<import('../shared/account-usage.js').AccountUsage>;
  executeCommand?(
    processId: string,
    cwd: string,
    command: string,
    output: (stream: 'stdout' | 'stderr', bytes: Buffer, capReached: boolean) => void,
  ): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  terminateCommand?(processId: string): Promise<void>;
  readonly epoch: string;
  readonly pid: number | undefined;
  readonly ready: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  diagnostics(): CodexDiagnostics;
  searchFiles?(
    cwd: string,
    query: string,
    signal: AbortSignal,
  ): Promise<import('./generated/FuzzyFileSearchResponse.js').FuzzyFileSearchResponse>;
  listSkills?(
    cwd: string,
    forceReload?: boolean,
  ): Promise<import('../shared/skills.js').SkillCatalog>;
  readRuntimeSettings(
    cwd: string | undefined,
    options?: { modelsOnly: boolean },
  ): Promise<RuntimeSettings>;
  updateLiveSettings?(
    id: string,
    cwd: string,
    turnId: string,
    settings: import('../shared/types.js').LiveSettings,
  ): Promise<Partial<Omit<import('../shared/types.js').LiveSettingsState, 'turnId'>>>;
  reloadMcpConfig?(): Promise<import('./mcp-reload.js').McpReloadReceipt>;
  readGlobalDefaults?(): Promise<GlobalDefaultsSnapshot>;
  saveGlobalDefaults?(input: SaveGlobalDefaultsInput): Promise<ModelDefaultsResult>;
  saveModelDefaults(settings: ModelDefaults): Promise<ModelDefaultsResult>;
  onEvent(listener: (event: CodexEvent) => void): () => void;
  listThreads(
    cwd: string | string[],
    cursor?: string,
    archived?: boolean,
    searchTerm?: string,
    includedThreadIds?: string[],
  ): Promise<ThreadPage>;
  archiveThread(id: string): Promise<void>;
  renameThread(id: string, name: string): Promise<void>;
  unarchiveThread(id: string): Promise<ThreadView>;
  readThread(id: string): Promise<ThreadView>;
  /** Recovery evidence for a known turn, without loading its items. */
  readExecutionHistory?(id: string, turnId: string): Promise<ThreadView>;
  /** One recent-to-old history page, without reading the rest of the conversation. */
  readThreadPage?(id: string, cursor?: string, options?: HistoryReadOptions): Promise<ThreadView>;
  canReadDeferredOutput?(): boolean;
  readThreadItem?(id: string, turnId: string, itemId: string): Promise<ItemView>;
  readThreadTurnItems?(id: string, turnId: string): Promise<ItemView[]>;
  loadedThreadActivity?(): Promise<ReadonlySet<ThreadView['status']>>;
  readThreadMetadata(id: string): Promise<ThreadView>;
  createThread(cwd: string, settings?: Settings, beforeStart?: () => void): Promise<ThreadView>;
  forkThread(
    id: string,
    cwd: string,
    settings?: Settings,
    options?: ForkHistoryOptions,
  ): Promise<ThreadView>;
  resumeThread(
    id: string,
    cwd: string,
    settings?: Settings,
    options?: HistoryReadOptions,
  ): Promise<ThreadView>;
  readonly mediaInput?: boolean;
  startTurn(
    id: string,
    cwd: string,
    text: string,
    settings?: Settings,
    images?: string[],
    skills?: import('../shared/skills.js').SkillReference[],
    clientUserMessageId?: string,
    outputSchema?: import('./generated/serde_json/JsonValue.js').JsonValue,
    media?: import('./media-input.js').MediaInput[],
    beforeStart?: () => void,
  ): Promise<TurnView>;
  captureToolTurnSettings?(id: string): ToolTurnSettings;
  startToolOutputTurn?(id: string, turn: ToolOutputTurn): Promise<TurnView>;
  /** Match a live call seen on the owned app-server connection to its MCP request. */
  managedSessionCall?(
    threadId: string,
    callId: string,
    tool: import('./managed-mcp.js').ManagedSessionTool,
    args: unknown,
  ): string | undefined;
  /** Native inline review scoped to this session's working directory. */
  startReview(id: string, target?: ReviewTarget): Promise<TurnView>;
  steerTurn(
    id: string,
    turnId: string,
    text: string,
    images?: string[],
    clientUserMessageId?: string,
    media?: import('./media-input.js').MediaInput[],
  ): Promise<{ turnId: string }>;
  interruptTurn(id: string, turnId: string): Promise<void>;
  listGuardianDenials?(id: string): import('../shared/guardian-denials.js').GuardianDenial[];
  approveGuardianDenial?(id: string, denialId: string): Promise<void>;
  getGoal?(id: string): Promise<import('../shared/thread-goal.js').ThreadGoal | null>;
  mutateGoal?(
    id: string,
    mutation: import('../shared/thread-goal.js').GoalMutation,
  ): Promise<import('../shared/thread-goal.js').ThreadGoal | null>;
  recapThread?(id: string, prompt: string): Promise<string>;
  compactThread(id: string): Promise<void>;
  respond(actionId: string, resolution: ActionResolution): Promise<void>;
}
