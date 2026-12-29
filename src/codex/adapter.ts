import { instructionHookArguments, type InstructionHooks } from './instruction-hooks.js';
import { checkMcpStartup, McpReloadObservation, type McpReloadReceipt } from './mcp-reload.js';
import type { GlobalDefaultsSnapshot, SaveGlobalDefaultsInput } from '../shared/global-defaults.js';
import type { ConfigEdit } from './generated/v2/ConfigEdit.js';
import { HISTORY_PAGE_SIZE, INITIAL_HISTORY_TURNS, historyCursor } from './history-cursor.js';
import { questionAnswers } from '../shared/question-resolution.js';
import { nullLogger, type Logger } from '../logging/logger.js';
import { errorFields } from '../logging/fields.js';
import { logContext, withLogContext } from '../logging/context.js';
import { CODEX_COMPATIBILITY } from './compatibility.js';
import { videoToolAvailable, checkMediaModel, type MediaInput } from './media-input.js';
import { readModels } from './models.js';
import { AccountUsageReader } from './account-usage.js';
import type { GetAccountRateLimitsResponse } from './generated/v2/GetAccountRateLimitsResponse.js';
import { SHELL_TIMEOUT_MS, SHELL_OUTPUT_BYTES } from '../shared/shell.js';
import type { CommandExecResponse } from './generated/v2/CommandExecResponse.js';
import type { CommandExecTerminateResponse } from './generated/v2/CommandExecTerminateResponse.js';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, realpath, rmdir } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';
import type { FsGetMetadataResponse } from './generated/v2/FsGetMetadataResponse.js';
import {
  codexEnvironment,
  codexFile,
  codexServerVersion,
  probeCodexIdentity,
  type CodexIdentity,
} from './identity.js';
import {
  MANAGED_MCP_TOKEN_ENV,
  ManagedMcpCalls,
  managedMcpArguments,
  type ManagedSessionTool,
} from './managed-mcp.js';
import { randomUUID } from 'node:crypto';
import { projectForkPolicy } from './project-fork.js';
import { readGoal } from './thread-goals.js';
import { GuardianDenials } from './guardian-denials.js';
import type { ThreadGoal, GoalMutation } from '../shared/thread-goal.js';
import { ThreadTitles } from './thread-titles.js';
import {
  collaborationSelection,
  reportedCollaborationMode,
  type CollaborationProvenance,
} from './collaboration.js';
import { TurnTokenUsage } from './turn-token-usage.js';
import { mapSessionTokenUsage } from './session-token-usage.js';
import { AppError } from '../shared/errors.js';
import { threadNameError } from '../shared/thread-name.js';
import {
  permissionModes,
  permissionModeUnavailable,
  permissionReviewerUnavailable,
} from '../shared/permissions.js';
import {
  permissionCapabilities,
  type PermissionRequirements,
  type ProfileProvenance,
} from './permissions.js';
import { mapAutoReview } from './auto-review.js';
import {
  normalizeElicitationRequest,
  validateElicitationResolution,
  validatePermissionResolution,
} from '../shared/elicitation.js';
import type {
  ActionResolution,
  PermissionCapabilities,
  RuntimeSettings,
  LiveSettings,
  LiveSettingsState,
  ReviewTarget,
  PendingAction,
  Settings,
  ModelDefaults,
  ModelDefaultsResult,
  ThreadPage,
  ItemView,
  ThreadView,
  TurnView,
} from '../shared/types.js';
import type { ClientRequest } from './generated/ClientRequest.js';
import type { ServerNotification } from './generated/ServerNotification.js';
import type { ServerRequest } from './generated/ServerRequest.js';
import type { InitializeResponse } from './generated/InitializeResponse.js';
import type { GetAccountResponse } from './generated/v2/GetAccountResponse.js';
import type { ModelListResponse } from './generated/v2/ModelListResponse.js';
import type { ConfigReadResponse } from './generated/v2/ConfigReadResponse.js';
import type { ConfigWriteResponse } from './generated/v2/ConfigWriteResponse.js';
import type { ConfigRequirementsReadResponse } from './generated/v2/ConfigRequirementsReadResponse.js';
import type { ExperimentalFeatureListResponse } from './generated/v2/ExperimentalFeatureListResponse.js';
import type { Thread } from './generated/v2/Thread.js';
import type { ThreadSettings } from './generated/v2/ThreadSettings.js';
import type { ThreadArchiveResponse } from './generated/v2/ThreadArchiveResponse.js';
import type { ThreadSetNameResponse } from './generated/v2/ThreadSetNameResponse.js';
import type { ThreadUnarchiveResponse } from './generated/v2/ThreadUnarchiveResponse.js';
import type { ThreadLoadedListResponse } from './generated/v2/ThreadLoadedListResponse.js';
import type { ThreadListResponse } from './generated/v2/ThreadListResponse.js';
import type { ThreadListParams } from './generated/v2/ThreadListParams.js';
import type { ThreadReadResponse } from './generated/v2/ThreadReadResponse.js';
import type { ThreadStartResponse } from './generated/v2/ThreadStartResponse.js';
import type { ThreadForkResponse } from './generated/v2/ThreadForkResponse.js';
import type { ThreadResumeResponse } from './generated/v2/ThreadResumeResponse.js';
import type { ThreadTurnsListResponse } from './generated/v2/ThreadTurnsListResponse.js';
import type { ThreadItemsListResponse } from './generated/v2/ThreadItemsListResponse.js';
import type { TurnStartResponse } from './generated/v2/TurnStartResponse.js';
import type { ReviewStartResponse } from './generated/v2/ReviewStartResponse.js';
import type { TurnSteerResponse } from './generated/v2/TurnSteerResponse.js';
import type { TurnInterruptResponse } from './generated/v2/TurnInterruptResponse.js';
import type { CommandExecutionApprovalDecision } from './generated/v2/CommandExecutionApprovalDecision.js';
import type { CommandExecutionRequestApprovalResponse } from './generated/v2/CommandExecutionRequestApprovalResponse.js';
import type { FileChangeRequestApprovalResponse } from './generated/v2/FileChangeRequestApprovalResponse.js';
import type { ToolRequestUserInputResponse } from './generated/v2/ToolRequestUserInputResponse.js';
import type { PermissionsRequestApprovalResponse } from './generated/v2/PermissionsRequestApprovalResponse.js';
import type { McpServerElicitationRequestResponse } from './generated/v2/McpServerElicitationRequestResponse.js';
import type { FileSystemPath } from './generated/v2/FileSystemPath.js';
import {
  mapItem,
  mapThread,
  mapTurn,
  mapTurnError,
  permissionSettings,
  serviceTierSettings,
  threadSettings,
  threadStatus,
  turnSettings,
  taskInput,
} from './mapping.js';
import {
  asCodexError,
  CodexError,
  isRecord,
  RpcTransport,
  type RpcId,
  type RpcNotification,
  type RpcServerRequest,
} from './transport.js';
import type {
  CodexClient,
  CodexImageOutput,
  CodexDiagnostics,
  CodexEvent,
  ForkHistoryOptions,
  HistoryReadOptions,
  ToolOutputTurn,
  ToolTurnSettings,
} from './types.js';
import type { ThreadCompactStartResponse } from './generated/v2/ThreadCompactStartResponse.js';
export type {
  CodexClient,
  CodexDiagnostics,
  CodexEvent,
  CodexEvent as AdapterEvent,
} from './types.js';
export { CodexError } from './transport.js';

export const VERIFIED_CODEX_VERSION = CODEX_COMPATIBILITY.recommended;
const VERIFIED_ADAPTER_CODEX_VERSION = '0.180.0';
const CAPABILITIES = [
  'command/exec',
  'command/exec/terminate',
  'thread/name/set',
  'thread/start',
  'thread/fork',
  'thread/read',
  'thread/list',
  'thread/resume',
  'thread/archive',
  'thread/loaded/list',
  'thread/unarchive',
  'thread/compact/start',
  'thread/turns/list',
  'thread/items/list',
  'turn/start',
  'review/start',
  'thread/goal/get',
  'thread/goal/set',
  'thread/goal/clear',
  'thread/approveGuardianDeniedAction',
  'turn/steer',
  'turn/interrupt',
  'model/list',
  'skills/list',
  'fuzzyFileSearch',
  'config/read',
  'config/batchWrite',
  'configRequirements/read',
  'experimentalFeature/list',
  'account/read',
  'account/rateLimits/read',
];
// The pinned stable bindings omit these experimental 0.180.0 fields and method.
type DeferredThreadItem = ThreadItemsListResponse['data'][number] & { outputDeferred?: boolean };
type AdapterRequest =
  | ClientRequest
  | {
      method: 'thread/items/read';
      params: { threadId: string; turnId: string; itemIds: string[] };
    };

type Responses = {
  'command/exec': CommandExecResponse;
  'command/exec/terminate': CommandExecTerminateResponse;
  'thread/name/set': ThreadSetNameResponse;
  initialize: InitializeResponse;
  'fs/getMetadata': FsGetMetadataResponse;
  'account/read': GetAccountResponse;
  'account/rateLimits/read': GetAccountRateLimitsResponse;
  'model/list': ModelListResponse;
  'mcpServerStatus/list': import('./generated/v2/ListMcpServerStatusResponse.js').ListMcpServerStatusResponse;
  'skills/list': import('./generated/v2/SkillsListResponse.js').SkillsListResponse;
  fuzzyFileSearch: import('./generated/FuzzyFileSearchResponse.js').FuzzyFileSearchResponse;
  'config/read': ConfigReadResponse;
  'config/batchWrite': ConfigWriteResponse;
  'config/mcpServer/reload': Record<string, never>;
  'configRequirements/read': ConfigRequirementsReadResponse;
  'experimentalFeature/list': ExperimentalFeatureListResponse;
  'thread/list': ThreadListResponse;
  'thread/read': ThreadReadResponse;
  'thread/start': ThreadStartResponse;
  'thread/fork': ThreadForkResponse;
  'thread/resume': ThreadResumeResponse;
  'thread/loaded/list': ThreadLoadedListResponse;
  'thread/archive': ThreadArchiveResponse;
  'thread/unarchive': ThreadUnarchiveResponse;
  'thread/compact/start': ThreadCompactStartResponse;
  'thread/inject_items': import('./generated/v2/ThreadInjectItemsResponse.js').ThreadInjectItemsResponse;
  'thread/turns/list': ThreadTurnsListResponse;
  'thread/items/list': Omit<ThreadItemsListResponse, 'data'> & { data: DeferredThreadItem[] };
  'thread/items/read': { data: DeferredThreadItem[] };
  'turn/start': TurnStartResponse;
  'review/start': ReviewStartResponse;
  'thread/goal/get': { goal: ThreadGoal | null };
  'thread/goal/set': { goal: ThreadGoal };
  'thread/goal/clear': { cleared: boolean };
  'thread/approveGuardianDeniedAction': unknown;
  'turn/steer': TurnSteerResponse;
  'turn/interrupt': TurnInterruptResponse;
};
export interface CodexAdapterOptions {
  logger?: Logger;
  binary: string;
  home?: string;
  /** Explicit argument override for the test simulator; production leaves this unset. */
  args?: string[];
  /** Injected by the gateway for this child only; independent clients receive no configuration. */
  managedMcp?: { name: string; url: string; token?: string };
  requestTimeoutMs?: number;
  titleTimeoutMs?: number;
  maxLineBytes?: number;
  maxStderrBytes?: number;
}
type ActionContext = {
  action: PendingAction;
  request: ServerRequest;
  decisions: Map<string, CommandExecutionApprovalDecision>;
  responding: boolean;
};

function hasModelSettings(settings?: Settings): boolean {
  return (
    settings?.model !== undefined ||
    settings?.reasoningEffort !== undefined ||
    settings?.serviceTier !== undefined
  );
}

function permissionPathLabel(path: FileSystemPath): string {
  if (path.type === 'path') return path.path;
  if (path.type === 'glob_pattern') return `匹配：${path.pattern}`;
  const special = path.value;
  const subpath =
    'subpath' in special && special.subpath !== null ? `（子路径：${special.subpath}）` : '';
  switch (special.kind) {
    case 'root':
      return '整个文件系统（/）';
    case 'minimal':
      return '系统基础运行目录';
    case 'project_roots':
      return `项目根目录${subpath}`;
    case 'tmpdir':
      return '系统临时目录（TMPDIR）';
    case 'slash_tmp':
      return '/tmp';
    case 'unknown':
      return `特殊路径：${special.path}${subpath}`;
  }
}

export class CodexAdapter implements CodexClient {
  private readonly accountUsage = new AccountUsageReader({
    account: () => this.call('account/read', { refreshToken: false }),
    limits: () => this.call('account/rateLimits/read', { excludeResetCreditDetails: true }),
    changed: () => this.publishRuntime(),
    authenticated: (value) => {
      this.state.authenticated = value;
    },
  });
  async refreshAccountUsage() {
    if (!this.ready) {
      this.accountUsage.invalidate('offline');
      return this.accountUsage.snapshot();
    }
    return this.accountUsage.refresh();
  }
  private readonly commandOutputs = new Map<
    string,
    Parameters<NonNullable<CodexClient['executeCommand']>>[3]
  >();
  private readonly managedMcpCalls = new ManagedMcpCalls();
  private instructionHooks?: InstructionHooks;
  bindInstructionHooks(hooks: InstructionHooks) {
    this.instructionHooks = hooks;
  }

  private withInstructions<T>(id: string, send: () => Promise<T>) {
    if (!this.instructionHooks) return send();
    return this.instructionHooks.beforePrompt(
      id,
      async (output) => {
        const receipt = await this.call('thread/inject_items', {
          threadId: id,
          items: [{ type: 'function_call_output', name: 'covro_instruction_snapshot', output }],
        });
        if (!isRecord(receipt) || Object.keys(receipt).length)
          throw new AppError('INSTRUCTIONS_UNAVAILABLE', 'Unconfirmed instruction delivery.', 503);
      },
      send,
    );
  }
  epoch = randomUUID();
  private child?: ChildProcessWithoutNullStreams;
  private identity?: CodexIdentity;
  private generatedImages?: CodexImageOutput;
  imageOutput() {
    return this.generatedImages;
  }

  private imageOutputFor(initialized: InitializeResponse, userHome: string, rpc: RpcTransport) {
    const platform = { darwin: 'macos', win32: 'windows', linux: 'linux' } as const;
    const os = platform[process.platform as keyof typeof platform];
    const home = initialized.codexHome;
    if (
      typeof home !== 'string' ||
      !isAbsolute(home) ||
      resolve(home) === parse(home).root ||
      !os ||
      initialized.platformOs !== os ||
      (os === 'windows' && !/^[a-z]:[\\/]/i.test(home))
    )
      return;
    const active = () => this.rpc === rpc && this.ready;
    // Use a process-private name to distinguish local stdio from a wrapper that
    // forwards stdio to a different filesystem, even on the same OS.
    const metadata = (path: string) =>
      rpc.request<FsGetMetadataResponse>('fs/getMetadata', { path }, undefined, 3000);
    let locality: Promise<boolean> | undefined;
    const verifyLocality = async () => {
      const marker = await mkdtemp(join(tmpdir(), `covro-codex-fs-${randomUUID()}-`));
      try {
        const result = await metadata(marker);
        return result?.isDirectory === true && result.isSymlink === false;
      } finally {
        await rmdir(marker);
      }
    };
    return {
      home: resolve(home),
      userHome,
      isCurrent: active,
      directoryMatches: async (path, expected) => {
        if (!active()) return false;
        try {
          locality ??= verifyLocality().then(
            (shared) => {
              if (!shared) locality = undefined;
              return shared;
            },
            () => {
              locality = undefined;
              return false;
            },
          );
          if (!(await locality) || !active()) return false;
          // A stdio wrapper can share temp storage while mounting a different home.
          const result = await metadata(path);
          const sameDirectory =
            expected.birthtimeMs > 0 && result?.createdAtMs > 0
              ? Math.trunc(expected.birthtimeMs) === result.createdAtMs
              : Math.trunc(expected.mtimeMs) === result?.modifiedAtMs;
          return (
            active() && sameDirectory && result?.isDirectory === true && result.isSymlink === false
          );
        } catch {
          return false;
        }
      },
    } satisfies CodexImageOutput;
  }
  launchIdentity() {
    return this.identity ? { ...this.identity } : undefined;
  }
  private rpc?: RpcTransport;
  private stopped = true;
  private starting?: Promise<void>;
  private recovering?: Promise<void>;
  private restartTimer?: NodeJS.Timeout;
  private restartAttempt = 0;
  private titles?: ThreadTitles;
  private readonly denials = new GuardianDenials();
  private readonly tokenUsage = new TurnTokenUsage();
  private readonly totalTokenUsage = new TurnTokenUsage();
  // Ordering only. Persisted archive state belongs exclusively to Codex.
  private archiveSequence = 0;
  private readonly archives = new Map<string, { archived: boolean; sequence: number }>();
  private listeners = new Set<(event: CodexEvent) => void>();
  private actions = new Map<string, ActionContext>();
  private actionIds = new Map<RpcId, string>();
  private stderrTail = Buffer.alloc(0);
  private disabled = new Set<string>();
  private liveCapabilities = new Map<
    string,
    NonNullable<RuntimeSettings['liveSettingsCapabilities']>
  >();
  private toolTurnSettings = new Map<string, ToolTurnSettings>();
  private permissionState = new Map<string, RuntimeSettings>();
  private state: CodexDiagnostics = {
    ready: false,
    connection: 'starting',
    codexVersion: null,
    verifiedVersion: VERIFIED_CODEX_VERSION,
    compatibility: 'unavailable',
    codexEpoch: this.epoch,
    authenticated: null,
    models: [],
    capabilities: [],
  };
  private readonly logger: Logger;
  constructor(private readonly options: CodexAdapterOptions) {
    this.logger = (options.logger ?? nullLogger).child({ component: 'codex' });
  }
  get pid(): number | undefined {
    return this.child?.pid;
  }
  get ready(): boolean {
    return this.state.ready;
  }
  diagnostics(): CodexDiagnostics {
    return { ...structuredClone(this.state), accountUsage: this.accountUsage.snapshot() };
  }
  onEvent(listener: (event: CodexEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(event: CodexEvent): void {
    for (const listener of this.listeners) listener(event);
  }
  private publishRuntime(): void {
    this.emit({ type: 'runtime', diagnostics: this.diagnostics() });
  }

  async start(): Promise<void> {
    if (this.starting) return this.starting;
    this.stopped = false;
    this.starting = this.startProcess();
    try {
      await this.starting;
    } finally {
      this.starting = undefined;
    }
  }
  private async startProcess(): Promise<void> {
    if (this.child) throw new CodexError('CODEX_BUSY', 'Codex app-server is already started');
    this.epoch = randomUUID();
    this.disabled.clear();
    this.archives.clear();
    this.state = {
      ...this.state,
      codexEpoch: this.epoch,
      ready: false,
      connection: 'starting',
      error: undefined,
      capabilities: [],
    };
    this.accountUsage.invalidate('loading');
    this.publishRuntime();
    this.identity = undefined;
    this.generatedImages = undefined;
    try {
      const env = codexEnvironment(this.options.home);
      const userHome = homedir();
      const managedMcp = this.options.managedMcp;
      if (managedMcp?.token) env[MANAGED_MCP_TOKEN_ENV] = managedMcp.token;
      this.managedMcpCalls.clear();
      // Custom stdio transports (embedded callers/tests) may use Node rather than the CLI.
      // Managed configuration never supplies args and always requires a Codex CLI probe.
      const identity = await probeCodexIdentity(
        this.options.binary,
        this.options.home,
        this.options.args !== undefined,
      );
      const version = identity.version;
      this.state.codexVersion = version;
      this.logger.info('codex.starting', { codexEpoch: this.epoch, codexVersion: version });
      this.permissionState.clear();
      this.toolTurnSettings.clear();
      this.liveCapabilities.clear();
      this.denials.clear();
      this.state.compatibility = CODEX_COMPATIBILITY.verified.includes(version)
        ? 'verified'
        : 'unverified';
      const child = spawn(
        identity.resolved,
        [
          ...(this.options.args ?? ['app-server', '--listen', 'stdio://']),
          ...(managedMcp
            ? managedMcpArguments(managedMcp.url, managedMcp.name, Boolean(managedMcp.token))
            : []),
          ...(managedMcp?.token &&
          this.instructionHooks &&
          version === VERIFIED_ADAPTER_CODEX_VERSION
            ? instructionHookArguments(managedMcp.name)
            : []),
        ],
        { env, stdio: ['pipe', 'pipe', 'pipe'], shell: false },
      );
      this.child = child;
      const rpc = new RpcTransport(child.stdin, child.stdout, {
        timeoutMs: this.options.requestTimeoutMs,
        maxLineBytes: this.options.maxLineBytes,
        logger: this.logger.child({ codexEpoch: this.epoch, component: 'codex.rpc' }),
      });
      this.rpc = rpc;
      this.titles = new ThreadTitles(
        rpc,
        this.options.titleTimeoutMs,
        this.logger.child({ codexEpoch: this.epoch, component: 'codex.titles' }),
      );
      child.stderr.on('data', (chunk: Buffer) => {
        const max = this.options.maxStderrBytes ?? 64 * 1024;
        this.stderrTail = Buffer.concat([this.stderrTail, chunk.subarray(-max)]).subarray(-max);
      });
      child.on('error', (error) =>
        rpc.fail(new CodexError('CODEX_UNAVAILABLE', `Cannot start Codex: ${error.message}`, true)),
      );
      child.on('exit', (code, signal) => {
        this.logger[this.stopped ? 'info' : 'error']('codex.exited', {
          codexEpoch: this.epoch,
          exitCode: code,
          signal,
          receivedBytes: this.stderrTail.length,
        });
        rpc.fail(
          new CodexError(
            'CODEX_UNAVAILABLE',
            `Codex exited (${signal ?? code ?? 'unknown'})`,
            true,
          ),
        );
        if (this.child === child) this.child = undefined;
      });
      rpc.on('notification', (message: RpcNotification) => {
        if (this.rpc !== rpc) return;
        try {
          this.notification(message);
        } catch (error) {
          rpc.fail(asCodexError(error));
        }
      });
      rpc.on('request', (message: RpcServerRequest) => {
        void this.serverRequest(message).catch((error: unknown) => rpc.fail(asCodexError(error)));
      });
      rpc.on('failure', (error: CodexError) => {
        if (this.rpc !== rpc) return;
        const wasReady = this.ready;
        this.state.ready = false;
        this.managedMcpCalls.clear();
        this.tokenUsage.clear();
        this.totalTokenUsage.clear();
        this.denials.clear();
        this.state.connection = 'unavailable';
        this.accountUsage.invalidate('offline');
        this.state.error = error.message;
        this.expireActions();
        this.publishRuntime();
        if (!child.killed) child.kill('SIGTERM');
        const kill = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        }, 2500);
        kill.unref();
        child.once('exit', () => clearTimeout(kill));
        if (wasReady && !this.stopped) {
          // Only metadata is logged: never RPC params, results, or session contents.
          this.logger.error('codex.connection_failed', {
            codexEpoch: this.epoch,
            ...errorFields(error),
          });
          this.scheduleRestart();
        }
      });
      // 0.167.0 negotiates human checkpoints; older servers ignore the additional capability.
      const capabilities = {
        experimentalApi: true,
        requiredHumanApproval: true,
        requestAttestation: false,
        explicitGatewayOauth: true,
      };
      const initialized = await this.call(
        'initialize',
        {
          clientInfo: { name: 'codex_web_ui', title: 'Codex Web UI', version: '0.1.0' },
          capabilities,
        },
        true,
      );
      if (!isRecord(initialized) || typeof initialized.userAgent !== 'string')
        throw new CodexError(
          'PROTOCOL_INCOMPATIBLE',
          'Codex initialize returned a malformed result',
          true,
        );
      const serverVersion = codexServerVersion(initialized.userAgent);
      this.state.codexVersion = serverVersion ?? null;
      this.state.compatibility = CODEX_COMPATIBILITY.verified.includes(serverVersion ?? '')
        ? 'verified'
        : 'unverified';
      if (
        !serverVersion ||
        (/^\d+\./.test(version) && serverVersion !== version) ||
        (await realpath(identity.resolved)) !== identity.executable ||
        (await codexFile(identity.executable)) !== identity.file
      )
        throw new CodexError(
          'PROTOCOL_INCOMPATIBLE',
          'Codex app-server identity differs from its CLI launch probe',
          true,
        );
      this.identity = { ...identity, version: serverVersion };
      this.generatedImages = this.imageOutputFor(initialized, userHome, rpc);
      await rpc.notify('initialized');
      const [account, models] = await Promise.all([
        this.call('account/read', { refreshToken: false }, true),
        readModels((params) => this.call('model/list', params, true)),
      ]);
      if (
        !isRecord(account) ||
        !Object.hasOwn(account, 'account') ||
        typeof account.requiresOpenaiAuth !== 'boolean'
      )
        throw new CodexError(
          'PROTOCOL_INCOMPATIBLE',
          'Codex account/read returned a malformed result',
          true,
        );
      this.state.authenticated = account.account !== null || !account.requiresOpenaiAuth;
      this.state.models = models;
      this.titles?.configure(
        account.account?.type === 'chatgpt',
        this.state.models.map((model) => model.id),
      );
      this.state.ready = true;
      this.state.connection = 'ready';
      this.logger.info('codex.ready', {
        codexEpoch: this.epoch,
        codexVersion: this.state.codexVersion,
      });
      this.state.capabilities = CAPABILITIES.filter((method) => !this.disabled.has(method));
      this.publishRuntime();
      // Quota service latency must not hold up the gateway or normal Codex work.
      void this.refreshAccountUsage();
    } catch (error) {
      const failure = asCodexError(error);
      this.logger.error('codex.start_failed', { codexEpoch: this.epoch, ...errorFields(failure) });
      this.state.ready = false;
      this.state.connection = 'unavailable';
      this.state.error = failure.message;
      this.publishRuntime();
      await this.stopProcess(failure);
      this.scheduleRestart();
      throw failure;
    }
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.accountUsage.invalidate('offline');
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    await this.starting?.catch(() => {});
    await this.recovering;
    if (!(await this.stopProcess()))
      throw new CodexError('CODEX_STOP_TIMEOUT', 'Managed Codex app-server did not exit');
  }
  private scheduleRestart(): void {
    if (this.stopped || this.restartTimer) return;
    const delay = Math.min(1000 * 2 ** Math.min(this.restartAttempt++, 5), 30_000);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      this.recovering = (async () => {
        const exited = await this.stopProcess();
        if (this.stopped) return;
        if (!exited) {
          this.scheduleRestart();
          return;
        }
        try {
          await this.start();
          this.restartAttempt = 0;
        } catch {
          this.scheduleRestart();
        }
      })();
      void this.recovering.finally(() => {
        this.recovering = undefined;
      });
    }, delay);
    this.restartTimer.unref();
  }
  private async stopProcess(
    reason = new CodexError('CODEX_UNAVAILABLE', 'Codex connection closed by this service', true),
  ): Promise<boolean> {
    const child = this.child;
    this.state.ready = false;
    this.state.connection = 'unavailable';
    this.expireActions();
    this.rpc?.fail(reason);
    if (!child || child.exitCode !== null || child.signalCode !== null) return true;
    if (child.pid === undefined) {
      if (this.child === child) this.child = undefined;
      return true;
    }
    child.stdin.end();
    const exited = await new Promise<boolean>((resolve) => {
      const term = setTimeout(() => child.kill('SIGTERM'), 1000);
      const kill = setTimeout(() => child.kill('SIGKILL'), 2500);
      const done = setTimeout(() => {
        cleanup();
        resolve(false);
      }, 3500);
      const cleanup = () => {
        clearTimeout(term);
        clearTimeout(kill);
        clearTimeout(done);
      };
      child.once('exit', () => {
        cleanup();
        resolve(true);
      });
    });
    if (exited && this.child === child) this.child = undefined;
    return exited;
  }
  private async call<M extends keyof Responses>(
    method: M,
    params: Extract<AdapterRequest, { method: M }>['params'],
    initializing = false,
    timeoutMs?: number,
  ): Promise<Responses[M]> {
    if (!this.rpc || (!initializing && !this.ready))
      throw new CodexError('CODEX_UNAVAILABLE', 'Codex is not ready');
    if (this.disabled.has(method))
      throw new CodexError(
        'PROTOCOL_INCOMPATIBLE',
        `Codex does not support ${method}`,
        false,
        -32601,
      );
    const rpc = this.rpc;
    try {
      return await rpc.request<Responses[M]>(method, params, undefined, timeoutMs);
    } catch (error) {
      // Codex also uses -32601 for unsupported operations on an individual thread store.
      if (
        !initializing &&
        this.rpc === rpc &&
        error instanceof CodexError &&
        error.rpcCode === -32601 &&
        !error.message.endsWith(' is not supported yet')
      ) {
        this.disabled.add(method);
        this.state.capabilities = this.state.capabilities.filter((name) => name !== method);
        this.state.error = `当前 Codex 缺少 ${method} 能力`;
        this.publishRuntime();
      }
      throw error;
    }
  }
  private async modelCatalog(provider: string) {
    const epoch = this.epoch;
    const models = await readModels((params) => this.call('model/list', params), provider);
    if (epoch !== this.epoch)
      throw new CodexError('CODEX_UNAVAILABLE', 'Codex changed while reading the model catalog');
    return { provider, models };
  }
  private async reportedCatalog(provider: string): Promise<Pick<RuntimeSettings, 'modelCatalog'>> {
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION) return {};
    try {
      return { modelCatalog: await this.modelCatalog(provider) };
    } catch {
      // A failed optional read must neither hide history nor undo an acknowledged mutation.
      return { modelCatalog: { provider, models: [], unavailable: true } };
    }
  }
  private async settingsContext(cwd: string, id?: string): Promise<RuntimeSettings | undefined> {
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION)
      return id ? this.permissionState.get(id) : undefined;
    if (id) {
      const current = this.permissionState.get(id);
      if (current?.modelProvider) return current;
      const thread = await this.readThreadHeader(id);
      return mapThread(thread).runtimeSettings;
    }
    const { config } = await this.call('config/read', { cwd, includeLayers: false });
    return {
      model: config.model,
      reasoningEffort: config.model_reasoning_effort,
      modelProvider: config.model_provider ?? 'openai',
    };
  }
  private async validateSettings(
    settings: Settings = {},
    current?: RuntimeSettings,
  ): Promise<void> {
    if (!hasModelSettings(settings)) return;
    if (this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION && !current?.modelProvider)
      throw new CodexError('PROTOCOL_INCOMPATIBLE', "Codex did not report this session's provider");
    const models =
      this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION
        ? (await this.modelCatalog(current!.modelProvider!)).models
        : this.state.models;
    const selectedModel = settings.model ?? current?.model;
    const model = models.find((entry) => entry.id === selectedModel);
    if (settings.model !== undefined && !model)
      throw new AppError('VALIDATION_ERROR', '模型不在当前 Codex 模型列表中');
    const effort =
      settings.reasoningEffort ?? (settings.model ? current?.reasoningEffort : undefined);
    if (
      effort != null &&
      !(
        model?.reasoningEfforts ??
        (selectedModel || this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION
          ? []
          : models.flatMap((entry) => entry.reasoningEfforts))
      ).includes(effort)
    )
      throw new AppError('VALIDATION_ERROR', '所选推理强度不受当前模型支持');
    const tier = settings.serviceTier !== undefined ? settings.serviceTier : current?.serviceTier;
    if (
      tier === 'fast' &&
      (model
        ? !model.serviceTiers?.includes('fast')
        : this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION)
    )
      throw new AppError('VALIDATION_ERROR', '所选模型不支持 Fast');
  }
  async listThreads(
    cwd: string | string[],
    cursor?: string,
    archived = false,
    searchTerm?: string,
    includedThreadIds?: string[],
  ): Promise<ThreadPage> {
    const sequence = ++this.archiveSequence;
    const result = await this.call('thread/list', {
      cwd,
      cursor,
      limit: includedThreadIds?.length ?? 30,
      ...(includedThreadIds && { includedThreadIds, useStateDbOnly: true }),
      archived,
      ...(searchTerm ? { searchTerm } : {}),
      modelProviders: [],
      sourceKinds: ['cli', 'appServer', 'vscode'],
      sortKey: 'updated_at',
      sortDirection: 'desc',
    });
    return {
      data: result.data.map((thread) => ({
        ...mapThread(thread),
        archived: this.observeArchive(thread.id, archived, sequence),
      })),
      nextCursor: result.nextCursor,
    };
  }

  private observeArchive(id: string, archived: boolean, sequence: number): boolean {
    const current = this.archives.get(id);
    if (current && current.sequence > sequence) return current.archived;
    this.archives.set(id, { archived, sequence });
    return archived;
  }

  private archiveChanged(id: string, archived: boolean): void {
    this.observeArchive(id, archived, ++this.archiveSequence);
    this.emit({ type: 'threadArchive', threadId: id, archived });
  }

  private async readArchiveState(thread: Thread): Promise<boolean> {
    if (thread.ephemeral) return false;
    const scope = {
      cwd: thread.cwd,
      modelProviders: [],
      sourceKinds: [
        'cli',
        'vscode',
        'exec',
        'appServer',
        'subAgent',
        'subAgentReview',
        'subAgentCompact',
        'subAgentThreadSpawn',
        'subAgentOther',
        'unknown',
      ],
    } satisfies ThreadListParams;
    // thread/read doesn't carry archive state. Older app-servers silently ignore the ID filter.
    if (this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION) {
      const indexed = { ...scope, includedThreadIds: [thread.id], useStateDbOnly: true, limit: 1 };
      let reason = 'thread_not_indexed';
      try {
        for (const archived of [true, false]) {
          const result = await this.call('thread/list', { ...indexed, archived });
          if (result.data.some((entry) => entry.id === thread.id)) return archived;
        }
      } catch (error) {
        // An unavailable state DB does not prove that a saved thread is unarchived.
        if (!(error instanceof CodexError) || error.rpcCode !== -32603) throw error;
        reason = 'state_db_unavailable';
      }
      this.logger.debug('codex.archive_lookup_fallback', {
        threadId: thread.id,
        codexEpoch: this.epoch,
        reason,
      });
    }
    // If neither index lookup found the thread, let Codex discover or repair rollout metadata.
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const page: ThreadListResponse = await this.call('thread/list', {
        ...scope,
        archived: true,
        cursor,
        limit: 100,
      });
      if (page.data.some((entry) => entry.id === thread.id)) return true;
      cursor = page.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size >= 1000))
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid archive pagination');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return false;
  }

  private async storedThread(thread: Thread, sequence: number): Promise<ThreadView> {
    const archived = await this.readArchiveState(thread);
    const view = mapThread(thread);
    return {
      ...view,
      runtimeSettings: {
        ...view.runtimeSettings!,
        ...(await this.reportedCatalog(thread.modelProvider)),
      },
      archived: this.observeArchive(thread.id, archived, sequence),
    };
  }

  async reloadMcpConfig(): Promise<McpReloadReceipt> {
    // Empty edits invalidate the plugin cache only on the probed CLI. The reload
    // RPC alone can leave both loaded and future sessions on the old plugin.
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION)
      throw new CodexError('PROTOCOL_INCOMPATIBLE', 'MCP reload has not been verified');
    const rpc = this.rpc;
    if (!rpc || !this.ready) throw new CodexError('CODEX_UNAVAILABLE', 'Codex is not ready');
    const epoch = this.epoch;
    const deadline = () => {
      const end = performance.now() + Math.min(this.options.requestTimeoutMs ?? 5000, 5000);
      return () => {
        if (!this.ready || this.rpc !== rpc || this.epoch !== epoch)
          throw new CodexError('CODEX_UNAVAILABLE', 'Codex changed during MCP reload', true);
        const remaining = Math.ceil(end - performance.now());
        if (remaining <= 0) throw new CodexError('RESULT_UNKNOWN', 'MCP reload timed out', true);
        return remaining;
      };
    };
    const remaining = deadline();
    const batch = await this.call(
      'config/batchWrite',
      { edits: [], reloadUserConfig: false },
      false,
      remaining(),
    );
    if (batch?.status !== 'ok')
      throw new CodexError('PROTOCOL_ERROR', 'MCP cache refresh was not confirmed');

    const observation = new McpReloadObservation();
    rpc.on('notification', observation.observe);
    const close = () => {
      rpc.off('notification', observation.observe);
    };
    try {
      const receipt = await this.call('config/mcpServer/reload', undefined, false, remaining());
      remaining();
      if (!isRecord(receipt) || Object.keys(receipt).length)
        throw new CodexError('PROTOCOL_ERROR', 'Invalid MCP reload receipt', true);
      return {
        close,
        verify: async (threadId) => {
          const check = deadline();
          return checkMcpStartup(async () => {
            for await (const loaded of this.loadedThreadIds(check)) {
              if (loaded !== threadId) continue;
              const result = await observation.read(
                threadId,
                this.options.managedMcp?.name,
                (cursor) =>
                  this.call(
                    'mcpServerStatus/list',
                    { threadId, cursor, limit: 50, detail: 'toolsAndAuthOnly' },
                    false,
                    check(),
                  ),
              );
              check();
              return result;
            }
            return { status: 'unverified', servers: [] };
          });
        },
      };
    } catch (error) {
      close();
      throw error;
    }
  }

  private async *loadedThreadIds(remaining?: () => number) {
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const page: ThreadLoadedListResponse = await this.call(
        'thread/loaded/list',
        {
          cursor,
          limit: 100,
        },
        false,
        remaining?.(),
      );
      yield* page.data;
      cursor = page.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size >= 1000))
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid loaded thread pagination');
      if (cursor) seen.add(cursor);
    } while (cursor);
  }

  private async loadedThread(id: string) {
    try {
      return (await this.call('thread/read', { threadId: id, includeTurns: false })).thread;
    } catch (error) {
      // A completed helper can unload after the loaded-thread snapshot.
      if (
        error instanceof CodexError &&
        error.rpcCode === -32600 &&
        error.message === `thread not loaded: ${id}`
      )
        return;
      throw error;
    }
  }

  async loadedThreadActivity() {
    const active = new Set<ReturnType<typeof threadStatus>>();
    if (!this.ready) return active;
    const epoch = this.epoch;
    for await (const id of this.loadedThreadIds()) {
      const thread = await this.loadedThread(id);
      if (thread?.status.type === 'active') active.add(threadStatus(thread.status));
    }
    if (this.epoch !== epoch || !this.ready)
      throw new CodexError('CODEX_UNAVAILABLE', 'Codex restarted during the idle check', true);
    return active;
  }

  /** Native archive also shuts down spawned descendants, even already-archived ones. */
  private async assertArchiveIdle(rootId: string): Promise<void> {
    const threads = new Map<string, Thread>();
    const read = async (id: string): Promise<Thread> => {
      let thread = threads.get(id);
      if (!thread) {
        thread = (await this.call('thread/read', { threadId: id, includeTurns: false })).thread;
        threads.set(id, thread);
      }
      return thread;
    };
    for await (const id of this.loadedThreadIds()) {
      let thread = threads.get(id) ?? (await this.loadedThread(id));
      if (!thread) continue;
      threads.set(id, thread);
      if (thread.status.type !== 'active') continue;
      const ancestors = new Set<string>();
      for (;;) {
        if (thread.id === rootId)
          throw new AppError('THREAD_BUSY', '会话或其子任务仍在运行，结束后才能归档', 409);
        if (!thread.parentThreadId) break;
        if (ancestors.has(thread.id))
          throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid thread ancestry');
        ancestors.add(thread.id);
        thread = await read(thread.parentThreadId);
      }
    }
  }

  async renameThread(id: string, name: string): Promise<void> {
    const problem = threadNameError(name);
    if (problem) throw new AppError('VALIDATION_ERROR', problem);
    const epoch = this.epoch;
    // A generated name may already be on the wire. Finish it before the explicit write.
    await this.titles?.prepareManualName(id);
    if (this.epoch !== epoch || !this.ready)
      throw new CodexError(
        'CODEX_UNAVAILABLE',
        '重命名等待期间 Codex 实例已变化，请核对名称',
        true,
      );
    await this.call('thread/name/set', { threadId: id, name: name.trim() });
  }

  async archiveThread(id: string): Promise<void> {
    await this.assertArchiveIdle(id);
    await this.call('thread/archive', { threadId: id });
    this.archiveChanged(id, true);
  }

  async unarchiveThread(id: string): Promise<ThreadView> {
    const { thread } = await this.call('thread/unarchive', { threadId: id });
    this.archiveChanged(id, false);
    return { ...mapThread(thread), archived: false };
  }
  private async readThreadHeader(id: string): Promise<Thread> {
    try {
      return (await this.call('thread/read', { threadId: id, includeTurns: false })).thread;
    } catch (error) {
      if (
        error instanceof CodexError &&
        error.rpcCode === -32600 &&
        error.message === `thread not loaded: ${id}`
      )
        throw new AppError('THREAD_NOT_FOUND', '会话尚未保存或已不存在', 404, { threadId: id });
      throw error;
    }
  }

  async readThreadMetadata(id: string): Promise<ThreadView> {
    const sequence = ++this.archiveSequence;
    return this.storedThread(await this.readThreadHeader(id), sequence);
  }
  async readThreadPage(
    id: string,
    continuation?: string,
    options?: HistoryReadOptions,
  ): Promise<ThreadView> {
    const epoch = this.epoch;
    let cursor: string | null = null;
    let beforeTurnId: string | undefined;
    if (continuation) {
      try {
        const decoded = JSON.parse(Buffer.from(continuation, 'base64url').toString('utf8'));
        if (
          decoded.threadId !== id ||
          decoded.epoch !== epoch ||
          (typeof decoded.cursor !== 'string' && typeof decoded.beforeTurnId !== 'string')
        )
          throw new Error('Invalid cursor');
        cursor = typeof decoded.cursor === 'string' ? decoded.cursor : null;
        beforeTurnId = decoded.beforeTurnId;
      } catch {
        throw new AppError('HISTORY_CURSOR_EXPIRED', '历史分页已失效，请重新同步会话。', 409);
      }
    }
    const sequence = ++this.archiveSequence;
    const header = await this.readThreadHeader(id);
    const page =
      header.historyMode === 'paginated'
        ? await this.tryReadPagedHistory(id, async () => {
            const seen = new Set<string>();
            let turns: Thread['turns'];
            do {
              const page: ThreadTurnsListResponse = await this.call('thread/turns/list', {
                threadId: id,
                cursor,
                limit:
                  !continuation && options?.initialSnapshot
                    ? INITIAL_HISTORY_TURNS
                    : HISTORY_PAGE_SIZE,
                sortDirection: 'desc',
                itemsView: 'summary',
              });
              const anchor = beforeTurnId
                ? page.data.findIndex((turn) => turn.id === beforeTurnId)
                : -1;
              if (anchor >= 0) beforeTurnId = undefined;
              turns = beforeTurnId ? [] : page.data.slice(anchor + 1);
              if (
                page.nextCursor &&
                (page.nextCursor === cursor || seen.has(page.nextCursor) || seen.size >= 1000)
              )
                throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid turn pagination');
              cursor = page.nextCursor;
              if (cursor) seen.add(cursor);
            } while (cursor && !turns.length);
            if (beforeTurnId)
              throw new AppError('HISTORY_CURSOR_EXPIRED', '历史分页已失效，请重新同步会话。', 409);
            const deferred = await this.hydrateTurns(id, turns, options?.deferOutput === true);
            return { turns, deferred };
          })
        : undefined;
    if (this.epoch !== epoch)
      throw new AppError('HISTORY_CURSOR_EXPIRED', '读取期间 Codex 已重启，请重新同步会话。', 409);
    if (!page) {
      if (continuation)
        throw new AppError('HISTORY_CURSOR_EXPIRED', '历史分页已失效，请重新同步会话。', 409);
      return this.readThreadWithTurns(id, sequence);
    }
    const { turns, deferred } = page;
    const view = await this.storedThread({ ...header, turns: turns.reverse() }, sequence);
    for (const turn of view.turns) {
      const items = deferred.get(turn.id);
      if (!items) continue;
      for (const item of turn.items) if (items.has(item.id)) item.outputDeferred = true;
    }
    return {
      ...view,
      history: { olderCursor: cursor ? historyCursor(id, epoch, { cursor }) : null },
    };
  }

  private async readTurnItems(id: string, turnId: string, deferOutput: boolean) {
    let cursor: string | null = null;
    const seen = new Set<string>();
    const items: Thread['turns'][number]['items'] = [];
    const deferred = new Set<string>();
    do {
      const page: Responses['thread/items/list'] = await this.call('thread/items/list', {
        threadId: id,
        turnId,
        cursor,
        limit: 20,
        sortDirection: 'asc',
        ...(deferOutput ? { deferOutput: { commandExecution: true, mcpToolCall: true } } : {}),
      });
      if (page.data.some((entry) => entry.turnId !== turnId))
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Mismatched turn item page');
      for (const entry of page.data) {
        items.push(entry.item);
        if (entry.outputDeferred) deferred.add(entry.item.id);
      }
      cursor = page.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size >= 1000))
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid item pagination');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return { items, deferred };
  }

  async readThreadTurnItems(id: string, turnId: string) {
    const { items, deferred } = await this.readTurnItems(id, turnId, this.canReadDeferredOutput());
    return items.map((item) => {
      const view = mapItem(item);
      if (deferred.has(view.id)) view.outputDeferred = true;
      return view;
    });
  }

  private async hydrateTurn(id: string, turn: Thread['turns'][number], deferOutput: boolean) {
    const { items, deferred } = await this.readTurnItems(id, turn.id, deferOutput);
    turn.items = items;
    return deferred;
  }

  private async hydrateTurns(id: string, turns: Thread['turns'], deferOutput: boolean) {
    const canDefer = deferOutput && this.canReadDeferredOutput();
    const pending = turns
      .map((turn) => ({ turn, defer: canDefer && turn.status !== 'inProgress' }))
      .filter(({ turn, defer }) => turn.itemsView !== 'full' || defer);
    const deferred = new Map<string, Set<string>>();
    const concurrency = 3;
    // Each turn owns an independent cursor and at most three page reads run at once.
    for (let start = 0; start < pending.length; start += concurrency)
      await Promise.all(
        pending.slice(start, start + concurrency).map(async ({ turn, defer }) => {
          const ids = await this.hydrateTurn(id, turn, defer);
          if (ids.size) deferred.set(turn.id, ids);
        }),
      );
    return deferred;
  }

  private async tryReadPagedHistory<T>(
    threadId: string,
    read: () => Promise<T>,
  ): Promise<T | undefined> {
    const epoch = this.epoch;
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof CodexError) || error.rpcCode !== -32601 || this.epoch !== epoch)
        throw error;
      this.logger.warn('codex.history_pagination_unavailable', {
        threadId,
        codexEpoch: epoch,
        ...errorFields(error),
      });
    }
  }

  private async readThreadWithTurns(id: string, sequence: number): Promise<ThreadView> {
    return this.storedThread(
      (await this.call('thread/read', { threadId: id, includeTurns: true })).thread,
      sequence,
    );
  }

  canReadDeferredOutput(): boolean {
    return (
      this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION &&
      !this.disabled.has('thread/items/read')
    );
  }

  async readThreadItem(id: string, turnId: string, itemId: string): Promise<ItemView> {
    const page = await this.call('thread/items/read', { threadId: id, turnId, itemIds: [itemId] });
    const entry = page.data.find(
      (candidate) => candidate.turnId === turnId && candidate.item.id === itemId,
    );
    if (!entry || entry.outputDeferred)
      throw new AppError('THREAD_ITEM_NOT_FOUND', '工具输出不可用。', 404);
    return mapItem(entry.item);
  }

  async readExecutionHistory(id: string, turnId: string): Promise<ThreadView> {
    const sequence = ++this.archiveSequence;
    const thread = await this.readThreadHeader(id);
    if (thread.historyMode !== 'paginated') return this.readThreadWithTurns(id, sequence);
    const turns = await this.tryReadPagedHistory(id, async () => {
      let cursor: string | null = null;
      const seen = new Set<string>();
      let latest: Thread['turns'][number] | undefined;
      let target: Thread['turns'][number] | undefined;
      let active: Thread['turns'][number] | undefined;
      do {
        const page: ThreadTurnsListResponse = await this.call('thread/turns/list', {
          threadId: id,
          cursor,
          limit: 100,
          sortDirection: 'desc',
          itemsView: 'notLoaded',
        });
        latest ??= page.data[0];
        target ??= page.data.find((turn) => turn.id === turnId);
        active ??= page.data.find((turn) => turn.status === 'inProgress');
        // Finding an active turn already precludes releasing the reservation. To confirm
        // completion, exhaust the status pages so an earlier active turn also protects it.
        if (target && (active || thread.status.type === 'active')) break;
        cursor = page.nextCursor;
        if (cursor && (seen.has(cursor) || seen.size >= 1000))
          throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid turn pagination');
        if (cursor) seen.add(cursor);
      } while (cursor);
      const turns = [...new Set([target, active])].filter(
        (turn): turn is Thread['turns'][number] => turn !== undefined && turn !== latest,
      );
      if (latest) turns.push(latest);
      return turns;
    });
    if (!turns) return this.readThreadWithTurns(id, sequence);
    return mapThread({ ...thread, turns });
  }

  async readThread(id: string): Promise<ThreadView> {
    const sequence = ++this.archiveSequence;
    const thread = await this.readThreadHeader(id);
    if (thread.historyMode !== 'paginated') return this.readThreadWithTurns(id, sequence);
    const turns = await this.tryReadPagedHistory(id, async () => {
      let cursor: string | null = null;
      const seen = new Set<string>();
      const turns: Thread['turns'] = [];
      do {
        const page: ThreadTurnsListResponse = await this.call('thread/turns/list', {
          threadId: id,
          cursor,
          limit: 100,
          sortDirection: 'asc',
          itemsView: 'summary',
        });
        for (const turn of page.data)
          if (turn.itemsView !== 'full') await this.hydrateTurn(id, turn, false);
        turns.push(...page.data);
        cursor = page.nextCursor;
        if (cursor && (seen.has(cursor) || seen.size >= 1000))
          throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid turn pagination');
        if (cursor) seen.add(cursor);
      } while (cursor);
      return turns;
    });
    if (!turns) return this.readThreadWithTurns(id, sequence);
    return this.storedThread({ ...thread, turns }, sequence);
  }
  async createThread(
    cwd: string,
    settings?: Settings,
    beforeStart?: () => void,
  ): Promise<ThreadView> {
    await this.validateSettings(
      settings,
      hasModelSettings(settings) ? await this.settingsContext(cwd) : undefined,
    );
    await this.validatePermissionSettings(cwd, settings);
    const titles = this.titles;
    beforeStart?.();
    const result = await this.call('thread/start', { cwd, ...threadSettings(settings) });
    this.instructionHooks?.sessionStart(result.thread.id, 'startup');
    this.tokenUsage.created(result.thread.id);
    this.totalTokenUsage.created(result.thread.id);
    titles?.register(result);
    return {
      ...mapThread(result.thread),
      runtimeSettings: await this.responseRuntimeSettings(result),
    };
  }
  private configuredPermissionMode(config: ConfigReadResponse['config']) {
    const profile = config.default_permissions;
    // Merged config can retain a profile from one layer and a legacy sandbox from
    // another. Managed requirements also affect which mechanism Codex selects.
    // Without an effective native boundary, neither field proves the preset.
    if (profile && config.sandbox_mode != null) return null;
    const workspace = config.sandbox_workspace_write;
    const customBoundary = Boolean(
      workspace &&
      (workspace.network_access ||
        workspace.writable_roots?.length ||
        workspace.exclude_tmpdir_env_var ||
        workspace.exclude_slash_tmp),
    );
    const mode =
      !customBoundary &&
      (Object.keys(permissionModes) as Array<keyof typeof permissionModes>).find((key) => {
        const preset = permissionModes[key];
        return (
          (!profile || profile === preset.profile) &&
          (profile === preset.profile || config.sandbox_mode === preset.sandbox) &&
          config.approval_policy === preset.approvalPolicy &&
          config.approvals_reviewer === preset.approvalReviewer
        );
      });
    return mode || null;
  }
  async readGlobalDefaults(): Promise<GlobalDefaultsSnapshot> {
    const result = await this.call('config/read', { includeLayers: true });
    const config = result.config;
    return {
      settings: {
        model: config.model ?? null,
        reasoningEffort: config.model_reasoning_effort ?? null,
        permissionMode: this.configuredPermissionMode(config),
      },
      models:
        this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION
          ? (await this.modelCatalog(config.model_provider ?? 'openai')).models
          : this.state.models,
      capabilities: await this.readPermissionCapabilities(undefined, config),
      version:
        result.layers?.find((layer) => layer.name.type === 'user' && !layer.name.profile)
          ?.version ?? null,
    };
  }
  async saveGlobalDefaults(input: SaveGlobalDefaultsInput): Promise<ModelDefaultsResult> {
    const settings = input.settings;
    if (settings.model === null && settings.reasoningEffort !== null)
      throw new AppError('VALIDATION_ERROR', 'Choose a model before setting reasoning effort');
    const { config } = await this.call('config/read', { includeLayers: false });
    await this.validateSettings(
      {
        ...(settings.model === null ? {} : { model: settings.model }),
        ...(settings.reasoningEffort === null ? {} : { reasoningEffort: settings.reasoningEffort }),
      },
      {
        model: settings.model,
        reasoningEffort: settings.reasoningEffort,
        modelProvider: config.model_provider ?? 'openai',
      },
    );
    const edits: ConfigEdit[] = [
      { keyPath: 'model', value: settings.model, mergeStrategy: 'replace' },
      {
        keyPath: 'model_reasoning_effort',
        value: settings.reasoningEffort,
        mergeStrategy: 'replace',
      },
    ];
    if (settings.permissionMode !== null) {
      const snapshot = await this.readGlobalDefaults();
      const unavailable = permissionModeUnavailable(
        settings.permissionMode,
        snapshot.capabilities,
        settings.model,
      );
      if (unavailable) throw new AppError('PERMISSION_MODE_UNAVAILABLE', unavailable);
      const preset = permissionModes[settings.permissionMode];
      edits.push(
        { keyPath: 'default_permissions', value: null, mergeStrategy: 'replace' },
        { keyPath: 'sandbox_mode', value: preset.sandbox, mergeStrategy: 'replace' },
        { keyPath: 'sandbox_workspace_write', value: null, mergeStrategy: 'replace' },
        { keyPath: 'approval_policy', value: preset.approvalPolicy, mergeStrategy: 'replace' },
        { keyPath: 'approvals_reviewer', value: preset.approvalReviewer, mergeStrategy: 'replace' },
      );
    }
    const result = await this.call('config/batchWrite', {
      edits,
      ...(input.version === null ? {} : { expectedVersion: input.version }),
      // Permission defaults must not be hot-reloaded into existing conversations.
      reloadUserConfig: false,
    });
    return { status: result.status };
  }
  async saveModelDefaults(settings: ModelDefaults): Promise<ModelDefaultsResult> {
    const context = await this.settingsContext(process.cwd());
    if (
      settings.modelProvider &&
      context?.modelProvider &&
      settings.modelProvider !== context.modelProvider
    )
      return { status: 'threadOnly' };
    await this.validateSettings(
      {
        model: settings.model,
        ...(settings.reasoningEffort === null ? {} : { reasoningEffort: settings.reasoningEffort }),
      },
      context,
    );
    // Match the CLI picker: write a complete pair to the owning server's user/profile config.
    // No file path or permission fields can be supplied by the browser.
    const result = await this.call('config/batchWrite', {
      edits: [
        { keyPath: 'model', value: settings.model, mergeStrategy: 'replace' },
        {
          keyPath: 'model_reasoning_effort',
          value: settings.reasoningEffort,
          mergeStrategy: 'replace',
        },
      ],
      // Do not replay permission defaults changed by another settings entry into active threads.
      reloadUserConfig: false,
    });
    return { status: result.status };
  }
  async readRuntimeSettings(
    cwd: string | undefined,
    options?: { modelsOnly: boolean },
  ): Promise<RuntimeSettings> {
    const { config } = await this.call('config/read', { cwd, includeLayers: false });
    // Config can contain credentials and instructions. Only displayable fields cross the gateway.
    const models = {
      modelProvider: config.model_provider ?? 'openai',
      ...(await this.reportedCatalog(config.model_provider ?? 'openai')),
      model: typeof config.model === 'string' ? config.model : null,
      reasoningEffort:
        typeof config.model_reasoning_effort === 'string' ? config.model_reasoning_effort : null,
      ...serviceTierSettings(config.service_tier),
    };
    if (options?.modelsOnly) return models;
    return {
      ...models,
      sandbox: config.sandbox_mode ?? null,
      approvalPolicy:
        typeof config.approval_policy === 'string'
          ? config.approval_policy
          : config.approval_policy
            ? 'granular'
            : null,
      approvalReviewer: config.approvals_reviewer ?? null,
      networkAccess:
        config.sandbox_mode === 'workspace-write'
          ? (config.sandbox_workspace_write?.network_access ?? null)
          : null,
      permissionMode:
        this.configuredPermissionMode(config) ??
        (typeof config.default_permissions === 'string' &&
        ![':workspace', ':read-only', ':danger-full-access'].includes(config.default_permissions)
          ? 'custom'
          : null),
      permissionProfile:
        typeof config.default_permissions === 'string'
          ? { id: config.default_permissions, extends: null }
          : null,
      writableRoots: config.sandbox_workspace_write?.writable_roots ?? null,
      excludeTmpdirEnvVar: config.sandbox_workspace_write?.exclude_tmpdir_env_var ?? null,
      excludeSlashTmp: config.sandbox_workspace_write?.exclude_slash_tmp ?? null,
      permissionCapabilities: await this.readPermissionCapabilities(undefined, config),
      liveSettingsCapabilities: this.liveCapabilities.get(''),
    };
  }
  private async readPermissionCapabilities(
    threadId?: string,
    config?: ConfigReadResponse['config'],
  ): Promise<PermissionCapabilities> {
    if (!CODEX_COMPATIBILITY.verified.includes(this.state.codexVersion ?? ''))
      return permissionCapabilities(
        null,
        false,
        `权限模式仅核验过 Codex ${VERIFIED_CODEX_VERSION}；当前版本 ${this.state.codexVersion ?? '未知'}`,
      );
    try {
      const [requirements, first] = await Promise.all([
        this.call('configRequirements/read', undefined),
        this.call('experimentalFeature/list', { limit: 200, ...(threadId ? { threadId } : {}) }),
      ]);
      if (!Object.hasOwn(requirements, 'requirements') || !Array.isArray(first.data))
        throw new Error('Permission capability response is incomplete');
      const features = [...first.data];
      let cursor = first.nextCursor;
      const seen = new Set<string>();
      while (cursor) {
        if (seen.has(cursor) || seen.size >= 100) throw new Error('Invalid feature pagination');
        seen.add(cursor);
        const page = await this.call('experimentalFeature/list', {
          limit: 200,
          cursor,
          ...(threadId ? { threadId } : {}),
        });
        features.push(...page.data);
        cursor = page.nextCursor;
      }
      this.liveCapabilities.set(threadId ?? '', {
        fast:
          this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION &&
          features.find((entry) => entry.name === 'step_model_switching')?.enabled === true,
        reviewer: this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION,
      });
      const configFeatures = config?.features;
      const explicit = isRecord(configFeatures) ? configFeatures.guardian_approval : undefined;
      const autoReview =
        typeof explicit === 'boolean'
          ? explicit
          : features.find((entry) => entry.name === 'guardian_approval')?.enabled === true;
      return permissionCapabilities(
        requirements.requirements as PermissionRequirements | null,
        autoReview,
      );
    } catch {
      this.liveCapabilities.delete(threadId ?? '');
      return permissionCapabilities(
        null,
        false,
        '无法核实当前 Codex 的功能和受管要求，请重试或检查版本支持',
      );
    }
  }
  private async validatePermissionSettings(
    cwd: string,
    settings?: Settings,
    threadId?: string,
  ): Promise<void> {
    if (!settings?.permissionMode && settings?.approvalReviewer === undefined) return;
    const epoch = this.epoch;
    const defaults =
      !threadId || !this.permissionState.has(threadId)
        ? await this.readRuntimeSettings(cwd)
        : undefined;
    const capabilities = defaults
      ? defaults.permissionCapabilities
      : await this.readPermissionCapabilities(threadId);
    if (epoch !== this.epoch)
      throw new AppError('CODEX_UNAVAILABLE', 'Codex 运行实例已变化，请重试');
    const model =
      settings.model ??
      (threadId ? this.permissionState.get(threadId)?.model : undefined) ??
      defaults?.model;
    const reason = settings.permissionMode
      ? permissionModeUnavailable(settings.permissionMode, capabilities, model)
      : permissionReviewerUnavailable(settings.approvalReviewer!, capabilities, model);
    if (reason) throw new AppError('PERMISSION_MODE_UNAVAILABLE', reason);
  }
  private rememberToolTurnSettings(
    id: string,
    settings: Pick<
      ThreadSettings,
      'model' | 'serviceTier' | 'approvalPolicy' | 'approvalsReviewer' | 'sandboxPolicy' | 'effort'
    > &
      Partial<Pick<ThreadSettings, 'activePermissionProfile' | 'summary'>> &
      CollaborationProvenance,
  ) {
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION) return;
    const { model, serviceTier, approvalPolicy, approvalsReviewer, sandboxPolicy, effort } =
      settings;
    const collaboration = reportedCollaborationMode(settings.collaborationMode).collaborationMode;
    this.toolTurnSettings.set(id, {
      model,
      serviceTier: serviceTier ?? 'default',
      approvalPolicy,
      approvalsReviewer,
      ...(settings.activePermissionProfile?.id
        ? { permissions: settings.activePermissionProfile.id }
        : { sandboxPolicy }),
      effort,
      summary: settings.summary,
      ...collaborationSelection(
        { collaborationMode: collaboration },
        { model, reasoningEffort: effort },
      ),
    });
  }

  captureToolTurnSettings(id: string) {
    const settings = this.toolTurnSettings.get(id);
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION || !settings)
      throw new AppError(
        'RESTART_RESUME_UNAVAILABLE',
        'Unable to confirm the current Codex turn settings',
        409,
      );
    return settings;
  }

  async startToolOutputTurn(id: string, { settings, ...turn }: ToolOutputTurn): Promise<TurnView> {
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION)
      throw new AppError(
        'RESTART_RESUME_UNAVAILABLE',
        'Tool-only turns require a verified Codex version',
        409,
      );
    const send = async () =>
      mapTurn(
        id,
        (await this.call('turn/start', { ...settings, ...turn, threadId: id, input: [] })).turn,
      );
    if (
      this.instructionHooks &&
      turn.toolOutput.name === 'covro_team_review' &&
      typeof turn.toolOutput.output === 'string'
    ) {
      turn.toolOutput = {
        ...turn.toolOutput,
        output: this.instructionHooks.reviewHint(id) + '\n' + turn.toolOutput.output,
      };
      return send();
    }
    return this.withInstructions(id, send);
  }

  private async responseRuntimeSettings(result: ThreadStartResponse): Promise<RuntimeSettings> {
    const {
      thread,
      model,
      serviceTier,
      approvalPolicy,
      approvalsReviewer,
      sandbox,
      reasoningEffort,
    } = result;
    this.rememberToolTurnSettings(thread.id, {
      model,
      serviceTier,
      approvalPolicy,
      approvalsReviewer,
      sandboxPolicy: sandbox,
      effort: reasoningEffort,
      activePermissionProfile: (result as ThreadStartResponse & ProfileProvenance)
        .activePermissionProfile,
      collaborationMode: (result as ThreadStartResponse & CollaborationProvenance)
        .collaborationMode,
    });
    const previous = this.permissionState.get(result.thread.id);
    const settings: RuntimeSettings = {
      modelProvider: result.modelProvider,
      ...(await this.reportedCatalog(result.modelProvider)),
      model: result.model ?? result.thread.model ?? null,
      ...reportedCollaborationMode(
        (result as ThreadStartResponse & CollaborationProvenance).collaborationMode,
      ),
      reasoningEffort: result.reasoningEffort ?? null,
      ...serviceTierSettings(result.serviceTier),
      ...permissionSettings(
        result.sandbox,
        result.approvalPolicy,
        result.approvalsReviewer,
        (result as ThreadStartResponse & ProfileProvenance).activePermissionProfile,
        result.cwd,
      ),
      permissionCapabilities: await this.readPermissionCapabilities(result.thread.id),
      liveSettingsCapabilities: this.liveCapabilities.get(result.thread.id),
    };
    const latest = this.permissionState.get(result.thread.id);
    const confirmed =
      latest && latest !== previous
        ? {
            ...latest,
            modelProvider: settings.modelProvider,
            modelCatalog: settings.modelCatalog,
            permissionCapabilities: settings.permissionCapabilities,
            liveSettingsCapabilities: settings.liveSettingsCapabilities,
          }
        : settings;
    this.permissionState.set(result.thread.id, confirmed);
    // The service correctly keeps a newer settings notification over a lifecycle response.
    // Publish availability alongside that newer state so the delayed capability read is not lost.
    if (confirmed !== settings)
      this.emit({ type: 'threadSettings', threadId: result.thread.id, settings: confirmed });
    return settings;
  }
  async resumeThread(
    id: string,
    cwd: string,
    settings?: Settings,
    options?: HistoryReadOptions,
  ): Promise<ThreadView> {
    await this.validateSettings(
      settings,
      hasModelSettings(settings) ? await this.settingsContext(cwd, id) : undefined,
    );
    await this.validatePermissionSettings(cwd, settings, id);
    const titles = this.titles;
    let result: ThreadResumeResponse;
    try {
      result = await this.call('thread/resume', {
        threadId: id,
        cwd,
        ...threadSettings(settings),
        excludeTurns: true,
      });
    } catch (error) {
      // Verified with two 0.164.0 processes, for both legacy and paginated histories.
      // -32600 alone covers many failures; match this thread's writer conflict exactly.
      if (
        error instanceof CodexError &&
        error.rpcCode === -32600 &&
        error.message === `thread ${id} already has an active writer`
      )
        throw new AppError('THREAD_IN_USE', '此会话正被其他进程使用', 409, { threadId: id });
      throw error;
    }
    if (result.thread.id !== id)
      throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Codex resumed a different thread', true);
    this.instructionHooks?.sessionStart(id, 'resume');
    titles?.register(result);
    const view = await this.readThreadPage(result.thread.id, undefined, options);
    return { ...view, runtimeSettings: await this.responseRuntimeSettings(result) };
  }
  async forkThread(
    id: string,
    cwd: string,
    settings?: Settings,
    options?: ForkHistoryOptions,
  ): Promise<ThreadView> {
    await this.validateSettings(
      settings,
      hasModelSettings(settings) ? await this.settingsContext(cwd, id) : undefined,
    );
    await this.validatePermissionSettings(cwd, settings, id);
    const titles = this.titles;
    const policy = options?.beforeProjectFork
      ? projectForkPolicy((await this.call('config/read', { cwd, includeLayers: false })).config)
      : undefined;
    options?.beforeProjectFork?.();
    const result = await this.call('thread/fork', {
      threadId: id,
      cwd,
      ...(policy?.params ?? threadSettings(settings)),
      // Omitting lastTurnId copies the persisted history, including an active turn's
      // interruption marker in the fork. The source is never resumed or interrupted.
      excludeTurns: true,
    });
    let forkedId: string | undefined;
    try {
      if (isRecord(result) && isRecord(result.thread) && typeof result.thread.id === 'string')
        forkedId = result.thread.id === id ? undefined : result.thread.id;
      const metadata = mapThread(result.thread);
      if (metadata.id === id)
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Codex fork returned the source thread ID');
      forkedId = metadata.id;
      if (
        policy &&
        (result.cwd !== cwd ||
          metadata.cwd !== cwd ||
          metadata.forkedFromId !== id ||
          !policy.matches(result))
      )
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Unexpected project fork receipt');
      const thread = await (options?.recentOnly
        ? this.readThreadPage(forkedId, undefined, options)
        : this.readThread(forkedId));
      if (thread.id !== forkedId)
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Codex returned a different fork thread ID');
      this.instructionHooks?.sessionStart(forkedId, 'fork');
      titles?.register(result);
      return { ...thread, runtimeSettings: await this.responseRuntimeSettings(result) };
    } catch (error) {
      const failure = asCodexError(error);
      // The mutating RPC already succeeded. A read failure cannot make a retry safe.
      throw new CodexError(
        failure.code,
        forkedId
          ? `已创建分支会话 ${forkedId}，但无法加载历史；请从会话列表重新打开，不要重复 fork。${failure.message}`
          : `Codex fork 已返回结果，但无法确认新会话；请检查会话列表，不要重复 fork。${failure.message}`,
        true,
        failure.rpcCode,
      );
    }
  }
  private fileSearches = 0;
  async searchFiles(cwd: string, query: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.fileSearches >= 4)
      throw new AppError('FILE_SEARCH_BUSY', 'File search is busy; retry shortly', 429);
    const cancellationToken = crypto.randomUUID();
    const epoch = this.epoch;
    const { requestId, operationId, threadId, sourceThreadId, turnId } = logContext();
    const context = {
      requestId,
      operationId,
      threadId,
      sourceThreadId,
      turnId,
      jobId: cancellationToken,
      codexEpoch: epoch,
    };
    const logger = this.logger.child({ ...context, component: 'file_search' });
    const started = performance.now();
    this.fileSearches++;
    const pending = withLogContext(context, () =>
      this.call('fuzzyFileSearch', { query, roots: [cwd], cancellationToken }, false, 6500),
    ).finally(() => {
      this.fileSearches--;
    });
    let abort: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      abort = () =>
        withLogContext(context, () => {
          // The native legacy endpoint cancels the previous request sharing this token.
          // Empty query/roots performs no replacement traversal. Never cancel a new runtime.
          if (this.ready && this.epoch === epoch)
            void this.call(
              'fuzzyFileSearch',
              { query: '', roots: [], cancellationToken },
              false,
              1500,
            ).catch(() => {});
          logger.debug('file_search.cancelled', {
            reason:
              signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
                ? 'timeout'
                : 'aborted',
            durationMs: Math.round(performance.now() - started),
          });
          reject(signal.reason);
        });
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
    try {
      return await Promise.race([pending, cancelled]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }
  async listSkills(cwd: string, forceReload = false) {
    const result = await this.call('skills/list', { cwds: [cwd], forceReload });
    const entries = result.data.filter((entry) => entry.cwd === cwd);
    if (entries.length !== 1)
      throw new AppError(
        'SKILLS_READ_FAILED',
        'Codex returned no unambiguous skill catalog for this directory',
        502,
      );
    return entries[0]!;
  }
  managedSessionCall(threadId: string, callId: string, tool: ManagedSessionTool, args: unknown) {
    if (this.ready) return this.managedMcpCalls.match(threadId, callId, tool, args);
  }

  private async validateMedia(id: string, media: MediaInput[], selected?: string) {
    const current = this.permissionState.get(id);
    const provider = current?.modelProvider;
    const model = selected ?? current?.model;
    const video = media.some((entry) => entry.kind === 'video');
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION || !provider || !model)
      throw new AppError(
        'MEDIA_INPUT_UNVERIFIED',
        'Cannot verify media support for this session.',
        409,
      );
    const epoch = this.epoch;
    let models;
    try {
      models = (await this.modelCatalog(provider)).models;
    } catch {
      throw new AppError(
        'MEDIA_INPUT_UNVERIFIED',
        'Cannot verify the provider model catalog. Retry later.',
        409,
      );
    }
    checkMediaModel(
      models.find((entry) => entry.id === model),
      video,
    );
    if (video) {
      const available = await videoToolAvailable(id, (params) =>
        this.call('mcpServerStatus/list', params, false, 5000),
      ).catch(() => false);
      if (!available)
        throw new AppError(
          'VIDEO_TOOL_UNAVAILABLE',
          'Cannot verify Video Understanding in this session. Check the connector and retry.',
          409,
        );
    }
    const latest = this.permissionState.get(id);
    if (
      this.epoch !== epoch ||
      latest?.modelProvider !== provider ||
      (selected ?? latest.model) !== model
    )
      throw new AppError(
        'MEDIA_INPUT_UNVERIFIED',
        'Session settings changed. Retry with the current model.',
        409,
      );
  }

  readonly mediaInput = true;
  async startTurn(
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
  ): Promise<TurnView> {
    await this.validateSettings(
      settings,
      hasModelSettings(settings) ? await this.settingsContext(cwd, id) : undefined,
    );
    await this.validatePermissionSettings(cwd, settings, id);
    if (media?.length) await this.validateMedia(id, media, settings?.model);
    return this.withInstructions(id, async () => {
      beforeStart?.();
      this.titles?.trackUserInput(id);
      const turn = mapTurn(
        id,
        (
          await this.call('turn/start', {
            threadId: id,
            cwd,
            input: taskInput(text, images, skills, media),
            ...(clientUserMessageId ? { clientUserMessageId } : {}),
            ...(outputSchema ? { outputSchema } : {}),
            ...turnSettings(cwd, settings),
            ...collaborationSelection(settings, this.permissionState.get(id)),
          })
        ).turn,
      );
      return turn;
    });
  }
  async updateLiveSettings(
    id: string,
    cwd: string,
    turnId: string,
    settings: LiveSettings,
  ): Promise<Partial<Omit<LiveSettingsState, 'turnId'>>> {
    // Exact experimental contract for the verified adapter version; stable generation intentionally omits this method.
    if (this.state.codexVersion !== VERIFIED_ADAPTER_CODEX_VERSION)
      throw new AppError('PROTOCOL_INCOMPATIBLE', '执行中配置更新尚未核验此 Codex 版本');
    const epoch = this.epoch;
    const current = this.permissionState.get(id);
    const patch: Partial<Omit<LiveSettingsState, 'turnId'>> = {};
    if (settings.serviceTier !== undefined) {
      await this.readPermissionCapabilities(id);
      if (!this.liveCapabilities.get(id)?.fast)
        throw new AppError(
          'LIVE_SETTINGS_UNAVAILABLE',
          '当前实例未启用 step_model_switching；Fast 下轮生效',
        );
      const models = current?.modelCatalog
        ? (await this.modelCatalog(current.modelCatalog.provider)).models
        : this.state.models;
      const model = models.find((entry) => entry.id === current?.model);
      if (settings.serviceTier === 'fast' && !model?.serviceTiers?.includes('fast'))
        throw new AppError('VALIDATION_ERROR', '当前轮次模型不支持 Fast');
      patch.serviceTier = settings.serviceTier;
    }
    if (settings.permissionMode) {
      await this.validatePermissionSettings(cwd, settings, id);
      // Only these two presets have identical sandbox/profile and approval policy.
      if (
        (current?.permissionMode === 'ask' || current?.permissionMode === 'auto-review') &&
        (settings.permissionMode === 'ask' || settings.permissionMode === 'auto-review')
      )
        patch.approvalReviewer = settings.permissionMode === 'ask' ? 'user' : 'auto_review';
    }
    if (epoch !== this.epoch)
      throw new AppError('CODEX_UNAVAILABLE', 'Codex 运行实例已变化，请重试');
    if (!Object.keys(patch).length) return patch;
    if (!this.rpc || !this.ready) throw new CodexError('CODEX_UNAVAILABLE', 'Codex is not ready');
    const result = await this.rpc.request<{ status: 'applied' | 'targetUnavailable' }>(
      'turn/settings/update',
      {
        threadId: id,
        turnId,
        ...(patch.serviceTier === undefined ? {} : { serviceTier: patch.serviceTier }),
        ...(patch.approvalReviewer === undefined
          ? {}
          : { approvalsReviewer: patch.approvalReviewer }),
      },
    );
    if (result.status === 'targetUnavailable')
      throw new AppError('TURN_CONFLICT', '目标任务已改变或不再活动，请刷新状态', 409);
    if (result.status !== 'applied')
      throw new CodexError('PROTOCOL_INCOMPATIBLE', 'Invalid turn/settings/update result', true);
    return patch;
  }
  async startReview(
    id: string,
    target: ReviewTarget = { type: 'uncommittedChanges' },
  ): Promise<TurnView> {
    const result = await this.withInstructions(id, () =>
      this.call('review/start', {
        threadId: id,
        target: target.type === 'commit' ? { ...target, title: null } : target,
        delivery: 'inline',
      }),
    );
    if (!isRecord(result) || result.reviewThreadId !== id)
      throw new CodexError(
        'PROTOCOL_INCOMPATIBLE',
        'Codex review returned a different thread; review result needs reconciliation',
        true,
      );
    return mapTurn(id, result.turn);
  }
  async steerTurn(
    id: string,
    turnId: string,
    text: string,
    images?: string[],
    clientUserMessageId?: string,
    media?: import('./media-input.js').MediaInput[],
  ): Promise<TurnSteerResponse> {
    if (media?.length) await this.validateMedia(id, media);
    return this.withInstructions(id, () =>
      this.call('turn/steer', {
        threadId: id,
        expectedTurnId: turnId,
        input: taskInput(text, images, undefined, media),
        ...(clientUserMessageId ? { clientUserMessageId } : {}),
      }),
    );
  }
  async interruptTurn(id: string, turnId: string): Promise<void> {
    await this.call('turn/interrupt', { threadId: id, turnId });
  }

  async getGoal(id: string): Promise<ThreadGoal | null> {
    try {
      return readGoal((await this.call('thread/goal/get', { threadId: id })).goal, id);
    } catch (error) {
      if (error instanceof Error && /goals feature is disabled/i.test(error.message))
        throw new AppError('GOAL_UNAVAILABLE', '当前 Codex 未启用 goals 功能', 409);
      throw error;
    }
  }
  async mutateGoal(id: string, mutation: GoalMutation): Promise<ThreadGoal | null> {
    if (mutation.action === 'clear') {
      await this.call('thread/goal/clear', { threadId: id, origin: 'user' });
      return null;
    }
    const { action: _, ...fields } = mutation;
    return readGoal(
      (await this.call('thread/goal/set', { threadId: id, origin: 'user', ...fields })).goal,
      id,
    );
  }
  async recapThread(id: string, prompt: string) {
    if (!this.titles) throw new CodexError('CODEX_UNAVAILABLE', 'Codex unavailable');
    return this.titles.recap(id, prompt);
  }
  listGuardianDenials(id: string) {
    return this.denials.list(id);
  }
  async approveGuardianDenial(id: string, denialId: string): Promise<void> {
    const event = this.denials.take(id, denialId);
    await this.call('thread/approveGuardianDeniedAction', { threadId: id, event });
  }
  async compactThread(id: string): Promise<void> {
    // The empty response acknowledges dispatch, not completion. Turn notifications
    // carry the compaction's identity and final outcome.
    await this.call('thread/compact/start', { threadId: id });
  }

  async executeCommand(
    processId: string,
    cwd: string,
    command: string,
    output: Parameters<NonNullable<CodexClient['executeCommand']>>[3],
  ) {
    this.commandOutputs.set(processId, output);
    try {
      return await this.call(
        'command/exec',
        {
          processId,
          cwd,
          command:
            process.platform === 'win32'
              ? ['cmd.exe', '/d', '/s', '/c', command]
              : ['/bin/sh', '-c', command],
          streamStdoutStderr: true,
          streamStdin: false,
          tty: false,
          timeoutMs: SHELL_TIMEOUT_MS,
          outputBytesCap: SHELL_OUTPUT_BYTES / 2,
          // Omit sandboxPolicy: preserve the server's configured permission policy.
        },
        false,
        SHELL_TIMEOUT_MS + 5000,
      );
    } finally {
      this.commandOutputs.delete(processId);
    }
  }
  async terminateCommand(processId: string): Promise<void> {
    await this.call('command/exec/terminate', { processId });
  }

  private notification(message: RpcNotification): void {
    if (this.titles?.notification(message)) return;
    const event = message as ServerNotification;
    const p = event.params;
    switch (event.method) {
      case 'hook/started':
      case 'hook/completed':
        this.instructionHooks?.observeHook(
          event.params.threadId,
          event.params.run,
          event.method === 'hook/started',
        );
        break;
      case 'mcpServer/startupStatus/updated': {
        const { threadId, name, status } = event.params;
        if (this.options.managedMcp?.name === name && status !== 'starting')
          this.instructionHooks?.availability(threadId, status === 'ready');
        break;
      }
      case 'account/updated':
        this.state.authenticated = null;
        this.accountUsage.invalidate('loading');
        if (this.ready) void this.refreshAccountUsage();
        break;
      case 'account/rateLimits/updated':
        // This notification is sparse; a full read preserves all buckets and metadata.
        if (this.ready) void this.refreshAccountUsage();
        break;
      case 'command/exec/outputDelta': {
        const { processId, stream, deltaBase64, capReached } = event.params;
        this.commandOutputs.get(processId)?.(
          stream,
          Buffer.from(deltaBase64, 'base64'),
          capReached,
        );
        break;
      }
      case 'thread/goal/updated':
        this.emit({ type: 'goal', threadId: event.params.threadId, goal: event.params.goal });
        break;
      case 'thread/goal/cleared':
        this.emit({ type: 'goal', threadId: event.params.threadId, goal: null });
        break;
      case 'thread/settings/updated':
        {
          this.rememberToolTurnSettings(event.params.threadId, event.params.threadSettings);
          const provider = event.params.threadSettings.modelProvider;
          const catalog = this.permissionState.get(event.params.threadId)?.modelCatalog;
          const observed: RuntimeSettings = {
            modelProvider: provider,
            modelCatalog:
              catalog?.provider === provider
                ? catalog
                : this.state.codexVersion === VERIFIED_ADAPTER_CODEX_VERSION && provider
                  ? { provider, models: [], unavailable: true }
                  : undefined,
            ...reportedCollaborationMode(
              (
                event.params.threadSettings as typeof event.params.threadSettings &
                  CollaborationProvenance
              ).collaborationMode,
            ),
            model: event.params.threadSettings.model ?? null,
            reasoningEffort: event.params.threadSettings.effort ?? null,
            ...serviceTierSettings(event.params.threadSettings.serviceTier),
            ...permissionSettings(
              event.params.threadSettings.sandboxPolicy,
              event.params.threadSettings.approvalPolicy,
              event.params.threadSettings.approvalsReviewer,
              event.params.threadSettings.activePermissionProfile,
              event.params.threadSettings.cwd,
            ),
            liveSettingsCapabilities: this.liveCapabilities.get(event.params.threadId),
            permissionCapabilities: this.permissionState.get(event.params.threadId)
              ?.permissionCapabilities,
          };
          this.permissionState.set(event.params.threadId, observed);
          this.emit({
            type: 'threadSettings',
            threadId: event.params.threadId,
            settings: observed,
          });
        }
        break;
      case 'item/autoApprovalReview/started':
      case 'item/autoApprovalReview/completed':
        if (event.method === 'item/autoApprovalReview/completed') this.denials.record(event.params);
        this.emit({
          type: 'autoReview',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
          review: mapAutoReview(event.params),
        });
        break;
      case 'thread/started':
        this.emit({ type: 'thread', thread: mapThread(event.params.thread) });
        break;
      case 'thread/archived':
        this.archiveChanged(event.params.threadId, true);
        break;
      case 'thread/unarchived':
        this.archiveChanged(event.params.threadId, false);
        break;
      case 'thread/name/updated':
        this.emit({
          type: 'threadName',
          threadId: event.params.threadId,
          name: event.params.threadName,
        });
        break;
      case 'thread/status/changed':
        this.emit({
          type: 'threadStatus',
          threadId: event.params.threadId,
          status: threadStatus(event.params.status),
        });
        break;
      case 'turn/started':
      case 'turn/completed': {
        const { threadId, turn } = event.params;
        if (event.method === 'turn/completed') {
          this.managedMcpCalls.finishTurn(threadId, turn.id);
          this.instructionHooks?.finishTurn(threadId, turn.id);
        }
        if (event.method === 'turn/started') {
          this.tokenUsage.started(threadId, turn.id);
          this.totalTokenUsage.started(threadId, turn.id);
        }
        const totalTokens =
          event.method === 'turn/completed'
            ? this.totalTokenUsage.completed(threadId, turn.id)
            : undefined;
        const outputTokens =
          event.method === 'turn/completed'
            ? this.tokenUsage.completed(threadId, turn.id)
            : undefined;
        this.emit({
          type: 'turn',
          threadId,
          turn: {
            ...mapTurn(threadId, turn),
            ...(outputTokens !== undefined ? { outputTokens } : {}),
            ...(totalTokens !== undefined ? { totalTokens } : {}),
          },
        });
        this.logger.info(event.method === 'turn/completed' ? 'turn.completed' : 'turn.started', {
          threadId,
          turnId: turn.id,
          codexEpoch: this.epoch,
          outcome: turn.status,
          ...(turn.error
            ? {
                errorCode:
                  turn.error.codexErrorInfo && typeof turn.error.codexErrorInfo === 'string'
                    ? turn.error.codexErrorInfo
                    : 'TURN_FAILED',
              }
            : {}),
        });
        if (event.method === 'turn/completed')
          this.expireActions(event.params.threadId, event.params.turn.id);
        break;
      }
      case 'thread/tokenUsage/updated':
        this.totalTokenUsage.updated(
          event.params.threadId,
          event.params.turnId,
          event.params.tokenUsage?.total?.totalTokens,
        );
        this.tokenUsage.updated(
          event.params.threadId,
          event.params.turnId,
          event.params.tokenUsage?.total?.outputTokens,
        );
        this.emit({
          type: 'tokenUsage',
          threadId: event.params.threadId,
          usage: mapSessionTokenUsage(event.params.tokenUsage, event.params.turnId),
        });
        break;
      case 'thread/compacted':
        this.instructionHooks?.sessionStart(event.params.threadId, 'compact');
        this.tokenUsage.compacted(event.params.threadId, event.params.turnId);
        this.totalTokenUsage.compacted(event.params.threadId, event.params.turnId);
        this.emit({ type: 'compactionCompleted', ...event.params });
        break;
      case 'item/started':
      case 'item/completed':
        if (
          event.method === 'item/completed' &&
          event.params.item.type === 'mcpToolCall' &&
          event.params.item.server === this.options.managedMcp?.name &&
          event.params.item.tool === 'get_effective_instructions'
        )
          this.instructionHooks?.completeRead(
            event.params.threadId,
            event.params.turnId,
            event.params.item,
          );
        if (this.options.managedMcp?.token)
          this.managedMcpCalls.observe(
            this.options.managedMcp.name,
            event.params.threadId,
            event.params.turnId,
            event.params.item,
            event.method === 'item/started',
          );
        if (event.params.item.type === 'commandExecution') {
          const item = event.params.item;
          this.emit({
            type: 'previewExecution',
            threadId: event.params.threadId,
            itemId: item.id,
            cwd: item.cwd,
            command: item.command,
            source: item.source,
          });
        }
        if (event.params.item.type === 'contextCompaction') {
          this.instructionHooks?.sessionStart(event.params.threadId, 'compact');
          this.tokenUsage.compacted(event.params.threadId, event.params.turnId);
          this.totalTokenUsage.compacted(event.params.threadId, event.params.turnId);
        }
        if (['agentMessage', 'plan', 'reasoning'].includes(event.params.item.type))
          this.emit({
            type: 'turnProgress',
            threadId: event.params.threadId,
            turnId: event.params.turnId,
          });
        this.emit({
          type: 'item',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
          item: {
            ...mapItem(event.params.item),
            ...(event.params.item.type === 'contextCompaction'
              ? { status: event.method === 'item/started' ? 'inProgress' : 'completed' }
              : {}),
          },
        });
        break;
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
      case 'item/commandExecution/outputDelta':
      case 'item/fileChange/outputDelta':
        // Background tool output can continue while the model stream is retrying.
        // Only model content proves that this turn's upstream stream resumed.
        if (!event.method.includes('outputDelta'))
          this.emit({
            type: 'turnProgress',
            threadId: event.params.threadId,
            turnId: event.params.turnId,
          });
        this.emit({
          type: 'delta',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
          itemId: event.params.itemId,
          field: event.method.includes('outputDelta') ? 'output' : 'text',
          delta: event.params.delta,
          itemType: event.method.split('/')[1]!,
        });
        break;
      case 'item/reasoning/summaryPartAdded':
      case 'rawResponse/completed':
        this.emit({
          type: 'turnProgress',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
        });
        break;
      case 'turn/diff/updated':
        this.emit({
          type: 'diff',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
          diff: event.params.diff,
        });
        break;
      case 'item/fileChange/patchUpdated':
        this.emit({
          type: 'item',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
          item: mapItem({
            type: 'fileChange',
            id: event.params.itemId,
            changes: event.params.changes,
            status: 'inProgress',
          }),
        });
        break;
      case 'serverRequest/resolved': {
        const actionId = this.actionIds.get(event.params.requestId);
        if (actionId) {
          const action = this.actions.get(actionId)?.action;
          if (action) this.actionLogger(action).info('action.resolved');
          this.emit({ type: 'actionResolved', actionId });
          this.actions.delete(actionId);
          this.actionIds.delete(event.params.requestId);
        }
        break;
      }
      case 'error':
        // Upstream retries/failures belong to a turn, not to the app-server process.
        this.emit({
          type: 'turnError',
          threadId: event.params.threadId,
          turnId: event.params.turnId,
          message: event.params.error.message,
          willRetry: event.params.willRetry,
          ...mapTurnError(event.params.error),
        });
        break;
      default: // Unknown noninteractive notifications cannot authorize any action.
        if (!isRecord(p)) break;
    }
  }
  private async serverRequest(message: RpcServerRequest): Promise<void> {
    // A replay of the same pending RPC keeps its original action and decision scope.
    const existingId = this.actionIds.get(message.id);
    if (existingId) {
      const action = this.actions.get(existingId)?.action;
      if (action) this.actionLogger(action).debug('action.replayed', { replayed: true });
      return;
    }
    if (isRecord(message.params) && this.titles?.isInternal(message.params.threadId)) {
      await this.rpc?.reject(
        message.id,
        -32601,
        'Interactive tools are disabled for isolated helper requests',
      );
      return;
    }
    const request = message as ServerRequest;
    const params: Record<string, unknown> = isRecord(message.params) ? message.params : {};
    const action: PendingAction = {
      actionId: randomUUID(),
      codexEpoch: this.epoch,
      rpcId: message.id,
      kind: 'unsupported',
      status: 'pending',
      title: '不支持的 Codex 交互请求',
      options: [],
      ...(typeof params.threadId === 'string' ? { threadId: params.threadId } : {}),
      ...(typeof params.turnId === 'string' ? { turnId: params.turnId } : {}),
    };
    const decisions = new Map<string, CommandExecutionApprovalDecision>();
    if (
      request.method === 'item/commandExecution/requestApproval' ||
      request.method === 'item/fileChange/requestApproval'
    ) {
      const humanCommand =
        request.method === 'item/commandExecution/requestApproval' &&
        params.kind === 'humanCommand';
      for (const [id, label] of [
        ['accept', '允许本次'],
        ['acceptForSession', '本会话允许'],
        ['decline', '拒绝'],
        ['cancel', '取消当前任务'],
      ] as const) {
        if (humanCommand && id === 'acceptForSession') continue;
        action.options.push({ id, label });
        decisions.set(id, id);
      }
      action.reason = request.params.reason ?? undefined;
      if (request.method === 'item/commandExecution/requestApproval') {
        const p = request.params;
        if (humanCommand) action.requiresHumanApproval = true;
        action.kind = p.networkApprovalContext ? 'network' : 'command';
        action.title = p.networkApprovalContext
          ? `网络权限：${p.networkApprovalContext.protocol}://${p.networkApprovalContext.host}`
          : '命令审批';
        action.command = p.command ?? undefined;
        action.cwd = p.cwd ?? undefined;
        action.details = {
          kind: p.kind,
          network: p.networkApprovalContext,
          commandActions: p.commandActions,
        };
        if (!humanCommand && p.proposedExecpolicyAmendment) {
          action.options.push({
            id: 'acceptWithRule',
            label: `允许并记住命令规则：${p.proposedExecpolicyAmendment.join(' ')}`,
          });
          decisions.set('acceptWithRule', {
            acceptWithExecpolicyAmendment: { execpolicy_amendment: p.proposedExecpolicyAmendment },
          });
        }
        if (!humanCommand)
          p.proposedNetworkPolicyAmendments?.forEach((amendment, index) => {
            const id = `networkRule:${index}`;
            action.options.push({ id, label: `应用网络规则：${JSON.stringify(amendment)}` });
            decisions.set(id, {
              applyNetworkPolicyAmendment: { network_policy_amendment: amendment },
            });
          });
      } else {
        action.kind = 'file';
        action.title = '文件变更审批';
        action.details = { itemId: request.params.itemId, grantRoot: request.params.grantRoot };
      }
    } else if (request.method === 'item/permissions/requestApproval') {
      const p = request.params;
      action.kind = 'permissions';
      action.title = '额外权限审批';
      action.reason = p.reason ?? undefined;
      action.cwd = p.cwd;
      action.options = [
        { id: 'accept', label: '当前任务允许' },
        { id: 'acceptForSession', label: '本会话允许' },
        { id: 'decline', label: '拒绝' },
      ];
      action.permissionRequest = {
        ...(p.permissions.network === null ? {} : { network: p.permissions.network.enabled }),
        ...(p.permissions.fileSystem === null
          ? {}
          : {
              fileSystem: {
                read: p.permissions.fileSystem.read ?? [],
                write: p.permissions.fileSystem.write ?? [],
                entries: (p.permissions.fileSystem.entries ?? []).map((entry) => ({
                  path: permissionPathLabel(entry.path),
                  access: entry.access,
                })),
                ...(p.permissions.fileSystem.globScanMaxDepth === undefined
                  ? {}
                  : {
                      globScanMaxDepth: p.permissions.fileSystem.globScanMaxDepth,
                    }),
              },
            }),
      };
      action.details = {
        itemId: p.itemId,
        environmentId: p.environmentId,
        permissions: p.permissions,
      };
    } else if (request.method === 'mcpServer/elicitation/request') {
      action.kind = 'elicitation';
      action.reason = request.params.message;
      action.elicitation = normalizeElicitationRequest(params);
      action.title = `${action.elicitation.approval ? 'MCP 工具审批' : 'MCP 交互'}：${request.params.serverName}`;
      action.options = [
        {
          id: 'accept',
          label: action.elicitation.approval
            ? '允许本次'
            : action.elicitation.mode === 'url'
              ? '已完成，继续'
              : '提交',
        },
        ...(action.elicitation.approval?.allowSession
          ? [{ id: 'acceptSession', label: '本会话允许' }]
          : []),
        { id: 'decline', label: '拒绝' },
        { id: 'cancel', label: '取消' },
      ];
      // Keep an unsupported schema reviewable while allowing an explicit decline/cancel.
      if (action.elicitation.schemaError)
        action.details = { requestedSchema: params.requestedSchema, mode: params.mode };
    } else if (request.method === 'item/tool/requestUserInput') {
      action.kind = 'questions';
      action.title = '需要你的回答';
      action.blocking = request.params.isBlocking;
      action.questions = request.params.questions.map((question) => ({
        ...question,
        options: question.options ?? [],
      }));
    } else {
      action.status = 'expired';
      action.reason = `当前 Web UI 尚未实现 ${message.method}`;
      this.emit({ type: 'action', action });
      this.state.error = action.reason;
      this.publishRuntime();
      await this.rpc!.reject(
        message.id,
        -32601,
        `Unsupported interactive request: ${message.method}`,
      );
      return;
    }
    this.actions.set(action.actionId, { action, request, decisions, responding: false });
    this.actionIds.set(message.id, action.actionId);
    this.actionLogger(action).info('action.requested');
    this.emit({ type: 'action', action: structuredClone(action) });
  }
  async respond(actionId: string, resolution: ActionResolution): Promise<void> {
    const context = this.actions.get(actionId);
    if (!context || context.action.codexEpoch !== this.epoch || !this.ready)
      throw new AppError('ACTION_EXPIRED', '此人工请求已失效', 409);
    if (context.responding) throw new AppError('ACTION_CONFLICT', '此人工请求已提交回答', 409);
    let response:
      | ToolRequestUserInputResponse
      | CommandExecutionRequestApprovalResponse
      | FileChangeRequestApprovalResponse
      | PermissionsRequestApprovalResponse
      | McpServerElicitationRequestResponse;
    if (context.request.method === 'item/permissions/requestApproval') {
      const decision = validatePermissionResolution(resolution);
      const requested = context.request.params.permissions;
      response = {
        permissions:
          decision === 'decline'
            ? {}
            : structuredClone({
                ...(requested.network === null ? {} : { network: requested.network }),
                ...(requested.fileSystem === null ? {} : { fileSystem: requested.fileSystem }),
              }),
        scope: decision === 'acceptForSession' ? 'session' : 'turn',
      };
    } else if (context.request.method === 'mcpServer/elicitation/request') {
      const content = validateElicitationResolution(
        normalizeElicitationRequest({ ...context.request.params }),
        resolution,
      );
      response = {
        action: (resolution as { decision: 'accept' | 'decline' | 'cancel' }).decision,
        content,
        _meta:
          'decision' in resolution && resolution.persist === 'session'
            ? { persist: 'session' }
            : null,
      };
    } else if (context.request.method === 'item/tool/requestUserInput') {
      response = { answers: questionAnswers(context.action.questions ?? [], resolution) };
    } else {
      if (
        !('decision' in resolution) ||
        'content' in resolution ||
        'persist' in resolution ||
        !context.decisions.has(resolution.decision)
      )
        throw new AppError('VALIDATION_ERROR', '此请求不支持所提交的决定');
      response = { decision: context.decisions.get(resolution.decision)! };
    }
    context.responding = true;
    try {
      await this.rpc!.respond(context.action.rpcId, response);
      this.actionLogger(context.action).info('action.reply_sent');
    } catch (error) {
      this.actionLogger(context.action).warn('action.reply_failed', errorFields(error));
      if (error instanceof CodexError && !error.uncertain) context.responding = false;
      throw error;
    }
  }
  private actionLogger(action: PendingAction): Logger {
    return this.logger.child({
      actionId: action.actionId,
      rpcId: action.rpcId,
      codexEpoch: action.codexEpoch,
      threadId: action.threadId,
      turnId: action.turnId,
      kind: action.kind,
      reason: action.requiresHumanApproval ? 'human_command' : undefined,
    });
  }
  private expireActions(threadId?: string, turnId?: string): void {
    for (const [id, context] of this.actions) {
      if (threadId && context.action.threadId !== threadId) continue;
      if (turnId && context.action.turnId !== turnId) continue;
      this.actionLogger(context.action).info('action.expired');
      this.emit({ type: 'action', action: { ...context.action, status: 'expired' } });
      this.actions.delete(id);
      this.actionIds.delete(context.action.rpcId);
    }
  }
}
