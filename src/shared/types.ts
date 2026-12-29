/** Browser-safe application contract. Upstream RPC types stay in src/codex. */
export type RunStatus =
  | 'idle'
  | 'running'
  | 'waitingApproval'
  | 'waitingInput'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'unknown';
export interface Settings {
  /** Next-turn collaboration preset; never changes global Codex defaults. */
  collaborationMode?: 'plan' | 'default';
  model?: string;
  reasoningEffort?: string;
  /** fast opts in; null explicitly clears Fast instead of inheriting it. */
  serviceTier?: 'fast' | null;
  /** Atomic user selection. Omitted permissions always inherit Codex's actual config. */
  permissionMode?: PermissionMode;
  approvalPolicy?: 'untrusted' | 'on-request' | 'never';
  approvalReviewer?: 'user' | 'auto_review';
  sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
}
/** Sparse edits eligible for the running turn; future selections remain in Settings. */
export type LiveSettings = Pick<Settings, 'serviceTier' | 'permissionMode'>;
export interface LiveSettingsState {
  turnId: string;
  serviceTier?: 'fast' | null;
  approvalReviewer?: 'user' | 'auto_review';
}
export type PermissionMode = 'ask' | 'auto-review' | 'full-access' | 'read-only';
export interface PermissionCapabilities {
  unavailableReason?: string;
  autoReview: boolean;
  allowedSandboxModes: string[] | null;
  allowedApprovalPolicies: string[] | null;
  allowedReviewers: string[] | null;
  allowedProfiles: string[] | null;
  autoReviewRequiredModels: string[];
}
/** Values reported by Codex; missing values are never replaced by guessed defaults. */
export interface RuntimeSettings {
  /** Native immutable provider of this session, or the effective new-session default. */
  modelProvider?: string;
  /** Absent on older servers; an empty catalog never falls back to another provider. */
  modelCatalog?: { provider: string; models: ModelInfo[]; unavailable?: boolean };
  /** Only present when reported by the running Codex instance. */
  collaborationMode?: 'plan' | 'default';
  /** Verified RPC plus thread feature availability; absent means unverified. */
  liveSettingsCapabilities?: { fast: boolean; reviewer: boolean };
  model: string | null;
  reasoningEffort: string | null;
  /** null is reported standard speed; omitted means the upstream did not report it. */
  serviceTier?: string | null;
  sandbox?: Settings['sandbox'] | 'external-sandbox' | null;
  approvalPolicy?: Settings['approvalPolicy'] | 'granular' | null;
  approvalReviewer?: string | null;
  networkAccess?: boolean | null;
  permissionMode?: PermissionMode | 'custom' | null;
  permissionProfile?: { id: string; extends: string | null } | null;
  writableRoots?: string[] | null;
  excludeTmpdirEnvVar?: boolean | null;
  excludeSlashTmp?: boolean | null;
  permissionCapabilities?: PermissionCapabilities;
}
export interface Project {
  id: string;
  name: string;
  rootPath: string;
  canonicalRoot: string;
  workspaceKey: string;
  available: boolean;
  githubRepositoryUrl?: string;
  error?: string;
}
export interface CreateProjectInput {
  path: string;
  name?: string;
}
export interface CloneProjectInput extends CreateProjectInput {
  clientOperationId: string;
  repository: string;
}
export interface ProjectClone {
  createdAt?: number;
  finishedAt?: number;
  id: string;
  path: string;
  name?: string;
  status:
    | 'cloning'
    | 'cancelling'
    | 'cancelled'
    | 'failed'
    | 'registration-failed'
    | 'completed'
    | 'interrupted';
  progress: string;
  /** Stable presentation codes; legacy progress/error text remains available for diagnostics. */
  progressStage?:
    | 'connecting'
    | 'receiving'
    | 'resolving'
    | 'checking_out'
    | 'counting'
    | 'compressing'
    | 'cancelling'
    | 'completed'
    | 'registration_failed'
    | 'timed_out'
    | 'interrupted'
    | 'cancelled'
    | 'failed';
  errorCode?:
    | 'CLONE_GIT_MISSING'
    | 'CLONE_AUTH_FAILED'
    | 'CLONE_HOST_KEY_FAILED'
    | 'CLONE_REPOSITORY_UNAVAILABLE'
    | 'CLONE_NETWORK_FAILED'
    | 'CLONE_TARGET_NOT_EMPTY'
    | 'CLONE_DISK_FULL'
    | 'CLONE_FAILED'
    | 'CLONE_REGISTRATION_FAILED'
    | 'CLONE_TIMED_OUT'
    | 'CLONE_INTERRUPTED'
    | 'CLONE_CANCELLED';
  percent?: number;
  error?: string;
  project?: Project;
}
export interface RenameProjectInput {
  name: string;
}
export interface ProjectList {
  data: Project[];
  /** Insertion point among visible registrations. Absent until explicitly ordered. */
  unassignedIndex?: number;
}
export interface ReorderProjectsInput {
  projectIds: string[];
  unassignedIndex?: number;
}
export interface FileChange {
  path: string;
  kind: string;
  diff: string;
}
/** Observed automatic review only; it is never a request for user authorization. */
export interface AutoReviewView {
  reviewId: string;
  targetItemId?: string;
  status: 'inProgress' | 'approved' | 'denied' | 'timedOut' | 'aborted' | 'unknown';
  actionLabel: string;
  actionSummary: string;
  /** Structured application labels; values remain verbatim upstream data. */
  presentation?: { kind: string; parts: { label: string; value: string }[] };
  cwd?: string;
  rationale?: string;
  riskLevel?: 'low' | 'medium' | 'high' | 'critical';
  userAuthorization?: 'unknown' | 'low' | 'medium' | 'high';
  startedAtMs: number;
  completedAtMs?: number;
}
/** Stored answer metadata; Chat-specific presentation actions are not executed by Covro. */
export type AnswerDisplayView =
  | {
      version: 1;
      mode: 'show';
      annotation?: { kind: 'wellbeingHelpline'; subject: 'answer' | 'prompt' };
      trustedContacts: 'check' | 'skip';
    }
  | { version: 1; mode: 'hide'; replacement: { kind: 'wellbeingPromptHelpline' } }
  | {
      version: 1;
      mode: 'block';
      reason:
        { kind: 'protection'; protectionType: string } | { kind: 'cyber'; trustedAccess?: boolean };
    }
  | {
      action: string;
      blockType: string | null;
      cyberTrustedAccess: boolean | null;
      checkTrustedContacts: boolean | null;
    };

export interface ItemView {
  id: string;
  type: string;
  /** Submission identity echoed by Codex, independent of its history item ID. */
  clientId?: string;
  agentNotification?: Pick<AgentNotification, 'id' | 'title' | 'message'>;
  sessionMessage?: import('./session-message.js').SessionMessage;
  status?: string;
  text?: string;
  images?: string[];
  imageCount?: number;
  /** Retrievable inline images, excluding unavailable and local file references. */
  deferredImages?: number;
  attachments?: import('./attachments.js').MediaAttachment[];
  /** Original bound draft, before file references are rendered as native paths. */
  submittedFileInput?: { text: string; files: import('./file-references.js').FileReference[] };
  /** Retain skill bindings only in submission snapshots, never in native history. */
  submittedSkills?: import('./skills.js').SkillReference[];
  /** Literal local attachments supplied by Codex, never browser upload names or URLs. */
  localAttachmentPaths?: string[];
  command?: string;
  cwd?: string;
  /** Native command result. Missing values stay unknown in older snapshots. */
  exitCode?: number;
  durationMs?: number;
  output?: string;
  /** The persisted tool output is available from the item endpoint. */
  outputDeferred?: boolean;
  /** Signals new command output to a reader that already opened the activity. */
  outputLength?: number;
  changePaths?: string[];
  changes?: FileChange[];
  details?: unknown;
  truncated?: boolean;
  error?: string;
  autoReview?: AutoReviewView;
  delivery?: 'async';
  phase?: 'commentary' | 'partial_answer' | 'final_answer';
  /** Answer-scoped upstream metadata. Display actions are not executable Web instructions. */
  moderation?: {
    moderated: boolean;
    display: AnswerDisplayView | null;
  } | null;
  questions?: AsyncQuestion[];
  questionReplies?: AsyncQuestionReply[];
}
export interface PendingUserMessage {
  /** Local entries have no server snapshot. Interrupted steers stay unknown even when actionable. */
  recovery?: 'local' | 'server';
  interrupted?: true;
  id: string;
  threadId: string;
  kind: 'start' | 'steer';
  turnId?: string;
  item: ItemView;
  status: 'submitting' | 'submitted' | 'unknown' | 'failed';
  createdAt: number;
}
export interface AsyncQuestion {
  title: string;
  options: string[] | null;
}
export interface AsyncQuestionReply {
  questionItemId: string;
  question: string;
  answer: string;
}
export interface TurnErrorMetadata {
  errorCode?: string;
  errorDetails?: string;
}
export interface TurnView extends TurnErrorMetadata {
  /** Latest verified child outcomes, derived before individual tool details are deferred. */
  nativeAgents?: import('./native-agent-progress.js').NativeAgentProgress[];
  diffDeferred?: boolean;
  rootTurnId?: string;
  /** Original turn for a gateway capacity continuation; execution IDs remain native. */
  retryOf?: string;
  id: string;
  threadId: string;
  status: RunStatus;
  /** Upstream Unix timestamps converted to milliseconds; absent in older history. */
  startedAt?: number;
  completedAt?: number;
  /** Upstream duration for the entire turn, in milliseconds; never measured by the browser. */
  durationMs?: number;
  /** Output tokens across this turn's model responses; absent if collection was incomplete. */
  outputTokens?: number;
  /** Total input + output tokens across this turn's model calls; absent if collection was incomplete. */
  totalTokens?: number;
  items: ItemView[];
  diff?: string;
  error?: string;
  /** Codex's upstream retry state; independent of the browser's gateway connection. */
  reconnect?: TurnErrorMetadata & { status: 'retrying' | 'failed'; message: string };
}
export interface CapacityRetryView {
  rootTurnId: string;
  turnId: string;
  status: 'waiting' | 'retrying' | 'cancelled' | 'stopped';
  /** Upcoming attempt while waiting; current attempt after dispatch. */
  attempt: number;
  limit: number;
  nextAttemptAt?: number;
  reason?: 'progress' | 'native' | 'limit' | 'error';
}
/** Counters from one upstream report. Omitted counters are unknown, including in partial reports. */
export interface TokenUsageBreakdown {
  totalTokens?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
}
export interface SessionTokenUsage {
  total?: TokenUsageBreakdown;
  /** Most recent model response, not the sum of responses in a turn. */
  last?: TokenUsageBreakdown;
  modelContextWindow?: number | null;
  turnId: string;
  model?: string | null;
  reportedAt: number;
  /** A later lifecycle event made the last response unsuitable for a context ratio. */
  invalidated?: 'compaction' | 'modelChanged';
  stale?: boolean;
}
export interface ThreadView {
  pendingQuestions?: import('./pending-questions.js').PendingQuestionState;
  /** Covro-only tracking; never an upstream cancellation or answer. */
  questionTracking?: Record<
    string,
    { status: 'dismissed' | 'submitting' | 'unknown'; updatedAt: number }
  >;
  /** Acknowledged publications for this task only, never inferred from future defaults. */
  liveSettings?: LiveSettingsState;
  capacityRetry?: CapacityRetryView;
  /** Absent means no current native goal snapshot has been read. */
  goal?: import('./thread-goal.js').ThreadGoal | null;
  /** Native Codex archive state, read from its index and lifecycle notifications. */
  archived?: boolean;
  id: string;
  runtimeSettings?: RuntimeSettings;
  tokenUsage?: SessionTokenUsage;
  forkedFromId?: string;
  projectId: string | null;
  cwd: string;
  source: string;
  /** Client recorded at creation; independent of the current executor. */
  originator?: string | null;
  title: string;
  status: RunStatus;
  turns: TurnView[];
  /** Submitted content awaiting a matching native user message; never execution evidence. */
  pendingMessages?: PendingUserMessage[];
  managed: boolean;
  /** Last definite resume failure; cleared on retry, successful acquisition or runtime reset. */
  resumeError?: ApiError;
  updatedAt?: number;
  actions: PendingAction[];
  historyTruncated?: boolean;
  historyMode?: 'legacy' | 'paginated';
  /** Present on a paged history window; turns are in chronological order. */
  history?: {
    olderCursor: string | null;
    /** Immediate predecessor when a byte limit cuts the recent window. */
    previousTurnId?: string;
  };
  /** Suppress automatic browser alerts only. Explicit Agent notices remain enabled. */
  notificationsMuted?: boolean;
  /** Native preview/history evidence, also available when a response omits turns. */
  hasMessages?: boolean;
  /** False for an unsent draft; pending executions remain visible until resolved. */
  historyVisible?: boolean;
  execution?: ExecutionMarker;
}
export type ThreadSummary = Pick<
  ThreadView,
  | 'id'
  | 'forkedFromId'
  | 'projectId'
  | 'source'
  | 'originator'
  | 'title'
  | 'status'
  | 'managed'
  | 'updatedAt'
  | 'archived'
  | 'historyVisible'
  | 'notificationsMuted'
> & {
  /** Project-local ordering only. Does not change native activity time. */
  pinnedAt?: number;
  /** At least one schedule can still trigger, independent of turn execution. */
  hasActiveLoops?: boolean;
  pendingActionCount: number;
  /** Changes when a pending approval is claimed, even while its action is still responding. */
  pendingApprovalCount?: number;
  /** Unanswered async question groups; independent of execution status. */
  pendingQuestionCount?: number;
  /** Stable identity of the latest known turn; absent when history is not loaded. */
  lastTurnId?: string;
  lastTurnStatus?: RunStatus;
  /** Present on server summaries with a known completed turn. */
  lastTurnRead?: boolean;
  /** A receipt can only dismiss the exact manual mark observed on entry. */
  unreadMarkId?: string;
};
export interface Question {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: { label: string; description: string }[];
}
export interface ActionOption {
  id: string;
  label: string;
}
export type ElicitationValue = string | number | boolean | string[];
export interface ElicitationField {
  name: string;
  title: string;
  description?: string;
  type: 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'multiEnum';
  required: boolean;
  options?: { value: string; label: string }[];
  default?: ElicitationValue;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  format?: 'email' | 'uri' | 'date' | 'date-time';
}
export interface ElicitationRequest {
  serverName: string;
  mode: 'form' | 'url';
  /** Message-only approval; persistence is offered only when advertised by this request. */
  approval?: { allowSession: boolean };
  url?: string;
  fields?: ElicitationField[];
  schemaError?: string;
}
export interface PermissionRequest {
  network?: boolean | null;
  fileSystem?: {
    read: string[];
    write: string[];
    entries: { path: string; access: string }[];
    globScanMaxDepth?: number;
  };
}
export interface PendingAction {
  blocking?: boolean;
  /** Managed checkpoint: a person must decide once; reusable approvals are invalid. */
  requiresHumanApproval?: boolean;
  actionId: string;
  codexEpoch: string;
  rpcId: string | number;
  kind:
    'command' | 'file' | 'questions' | 'network' | 'permissions' | 'elicitation' | 'unsupported';
  threadId?: string;
  turnId?: string;
  status: 'pending' | 'responding' | 'responded' | 'expired';
  title: string;
  reason?: string;
  command?: string;
  cwd?: string;
  details?: unknown;
  options: ActionOption[];
  questions?: Question[];
  /** Recorded native submission; secret answers are redacted. Empty lists are explicit skips. */
  questionAnswers?: Record<string, string[]>;
  permissionRequest?: PermissionRequest;
  elicitation?: ElicitationRequest;
}
export type ApprovalView = 'counts' | 'current' | 'all';
/** Web-only locator. Never include request parameters, options or display text. */
export type ApprovalReference = Pick<
  PendingAction,
  'actionId' | 'codexEpoch' | 'rpcId' | 'turnId' | 'kind'
> & {
  threadId: string;
  projectId: string | null;
};
export interface ApprovalEntry {
  threadId: string;
  projectId: string | null;
  title: string;
  action: PendingAction;
}
export interface ApprovalSnapshot {
  total: number;
  current: number;
  entries: ApprovalEntry[];
}
export type ActionResolution =
  | { decision: string; content?: Record<string, ElicitationValue>; persist?: 'session' }
  | { answers: Record<string, string[]>; skippedQuestionIds?: string[] };
export interface DismissQuestionsInput extends OperationInput {
  questionIds: string[];
}
export interface OperationInput {
  clientOperationId: string;
}
/** Saved together, independently of any thread's pending runtime settings. */
export interface ModelDefaults {
  /** Provider that supplied this selection; never changes the default provider. */
  modelProvider?: string;
  model: string;
  reasoningEffort: string | null;
}
export interface SaveModelDefaultsInput extends OperationInput {
  settings: ModelDefaults;
}
export interface ModelDefaultsResult {
  status: 'ok' | 'okOverridden' | 'threadOnly';
}
export interface ArchiveThreadInput extends OperationInput {
  archived: boolean;
}
export interface ConfirmCompatibilityInput extends OperationInput {
  codexEpoch: string;
  codexVersion: string;
  verifiedVersion: string;
  confirm: true;
}
export interface CreateThreadInput extends OperationInput {
  settings?: Settings;
}
export type SessionModelSettings = Pick<Settings, 'model' | 'reasoningEffort' | 'serviceTier'>;
export type SessionModelSelection = SessionModelSettings & { inheritSettings?: boolean };
/** A prepared team member receives its first task through dispatch, never a synthetic user prompt. */
export type CreateSessionInput = OperationInput & {
  notifications?: boolean;
  modelSelection?: SessionModelSelection;
} & (
    | { prompt: string; deferredMember?: never }
    | {
        deferredMember: { teamId: string; role: string; responsibility: string };
        prompt?: never;
      }
  );
export type ForkThreadInput = CreateThreadInput;
export interface ContinueInProjectInput extends OperationInput {
  targetProjectId: string;
}
export interface RenameThreadInput extends OperationInput {
  name: string;
}
export interface ResumeThreadInput extends CreateThreadInput {
  /** Kept for older clients; writer ownership is now checked by Codex, not this flag. */
  confirmExternalStopped?: boolean;
}
export interface TaskMessage {
  /** Replace one definitely failed manual submission in the same thread at dispatch. */
  replaceFailedId?: string;
  replaceInterrupted?: { id: string; turnId: string; confirmDuplicate: true };
  /** IDs of ready media uploads in this draft, never client paths or encoded media. */
  attachmentIds?: string[];
  files?: import('./file-references.js').FileReference[];
  skills?: import('./skills.js').SkillReference[];
  text: string;
  images?: string[];
}
export interface StartTurnInput extends CreateThreadInput, TaskMessage {
  /** Server-owned task prompt; ordinary messages never execute a preset. */
  taskKind?: 'init';
}
export type ReviewTarget =
  | { type: 'uncommittedChanges' }
  | { type: 'baseBranch'; branch: string }
  | { type: 'commit'; sha: string }
  | { type: 'custom'; instructions: string };
export interface StartReviewInput extends OperationInput {
  target?: ReviewTarget;
}
export interface SteerInput extends OperationInput, TaskMessage {
  expectedTurnId: string;
}
export interface RetryTurnInput extends CreateThreadInput {
  expectedTurnId: string;
}
export interface UpdateLiveSettingsInput extends OperationInput {
  expectedTurnId: string;
  settings: LiveSettings;
}
export interface InterruptInput extends OperationInput {
  expectedTurnId: string;
}
export interface ResolveActionInput extends OperationInput {
  resolution: ActionResolution;
}
export interface ReconcileInput extends OperationInput {
  confirmEnded: true;
}
export type OperationStatus = 'accepted' | 'dispatching' | 'acknowledged' | 'failed' | 'unknown';
export interface ApiError {
  code: string;
  message: string;
  clientOperationId?: string;
  details?: unknown;
}
export interface ExecutionMarker {
  operationId: string;
  threadId: string;
  turnId?: string;
  workspaceKey: string;
  codexEpoch: string;
  ended: boolean;
}
export interface Operation {
  clientOperationId: string;
  kind: string;
  target: string;
  status: OperationStatus;
  result?: unknown;
  error?: ApiError;
  createdAt: number;
  updatedAt: number;
  execution?: ExecutionMarker;
  reconciliation?: { at: number; decision: string };
}
export interface ThreadPage {
  data: ThreadView[];
  nextCursor: string | null;
}
/** A mutation receipt carries the same overview boundary as its real-time notification. */
export interface ThreadMutationResult {
  threadId: string;
  summary: ThreadSummary;
  cursor: Cursor;
}

export interface ThreadSummaryPage {
  data: ThreadSummary[];
  nextCursor: string | null;
  cursor: Cursor;
}
export interface ThreadLoopActivity {
  threadId: string;
  active: boolean;
}
export interface ModelInfo {
  /** Absent means the provider did not advertise input capabilities. */
  inputModalities?: ('text' | 'image' | 'audio')[];
  id: string;
  name: string;
  description: string;
  reasoningEfforts: string[];
  reasoningEffortsKnown?: boolean;
  isDefault?: boolean;
  defaultServiceTier?: string | null;
  defaultReasoningEffort?: string;
  serviceTiers?: string[];
}
export interface SystemInfo {
  previewAccessRevision?: string;
  accountUsage?: import('./account-usage.js').AccountUsage;
  ready: boolean;
  connection: 'starting' | 'ready' | 'unavailable';
  codexVersion: string | null;
  verifiedVersion: string;
  compatibility: 'verified' | 'unverified' | 'unavailable';
  compatibilityConfirmation: 'not-required' | 'required' | 'confirmed';
  codexEpoch: string;
  authenticated: boolean | null;
  authMode: 'local' | 'password' | 'cloudflare-access';
  models: ModelInfo[];
  capabilities: string[];
  error?: string;
  demo: boolean;
}
export interface Cursor {
  serverEpoch: string;
  seq: number;
}
export interface SubscribeMessage {
  type: 'subscribe';
  threadId: string;
  incremental?: boolean;
  subscriptionId?: number;
  after?: Cursor;
}
/** Live-only completion metadata; never replayed from conversation history. */
export interface TurnCompletion {
  notificationsMuted?: boolean;
  threadId: string;
  turnId: string;
  projectId: string | null;
  title: string;
  status: 'completed' | 'failed' | 'interrupted';
}
/** Only newly accepted notices trigger live delivery. Older events may lack an anchor. */
export interface AgentNotification {
  turnId?: string;
  itemId?: string;
  id: string;
  threadId: string;
  projectId: string | null;
  projectName: string | null;
  threadTitle: string;
  title: string;
  message: string;
}
export interface AttentionTarget {
  kind: 'action' | 'question';
  id: string;
}
/** Live-only signal for a newly actionable request. Never replayed from history. */
export interface AttentionRequest {
  notificationsMuted?: boolean;
  threadId: string;
  projectId: string | null;
  title: string;
  kind: 'answer' | 'approval';
  target: AttentionTarget;
}
export type ServerMessage = { subscriptionId?: number } & (
  | { type: 'snapshot'; cursor: Cursor; threadId: string; data: ThreadView }
  | { type: 'resync'; cursor: Cursor; threadId: string }
  | { type: 'subscribed'; cursor: Cursor; threadId: string; threadSeq: number }
  | {
      type: 'event';
      cursor: Cursor;
      previousThreadSeq?: number;
      /** Only on projects events. Keep the project array compatible with older clients. */
      unassignedIndex?: number;
      threadId?: string;
      kind:
        | 'thread'
        | 'threadPatch'
        | 'threadSummary'
        | 'threadLoopActivity'
        | 'runtime'
        | 'operation'
        | 'projects'
        | 'turnCompletion'
        | 'attentionRequest'
        | 'agentNotification';
      payload:
        | ThreadView
        | import('./thread-patch.js').ThreadPatch
        | ThreadSummary
        | ThreadLoopActivity
        | SystemInfo
        | Operation
        | Project[]
        | TurnCompletion
        | AttentionRequest
        | AgentNotification;
    }
  | { type: 'error'; threadId?: string; status?: number; error: ApiError }
);

export interface TextFile {
  path: string;
  content: string;
}
