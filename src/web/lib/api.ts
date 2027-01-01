import { checkSessionResponse, passwordMode } from './login-session';
import { errorMessage } from './error-message';
import { message, displayMessage } from '../i18n/messages';
import { localPreviewUrl } from './local-files';
import { scopeApi } from '../../shared/workspace-scope';
import type { McpReloadRequest, McpReloadResult } from '../../shared/mcp-reload';
import type {
  ApiError,
  ApprovalSnapshot,
  ApprovalView,
  AttentionRequest,
  TextFile,
  RuntimeSettings,
  Operation,
  ItemView,
  Project,
  ProjectList,
  ReorderProjectsInput,
  ProjectClone,
  CloneProjectInput,
  SystemInfo,
  ThreadMutationResult,
  ThreadSummaryPage,
  ThreadView,
} from '../../shared/types';
import type {
  GatewayConfig,
  GatewayConfigSnapshot,
  GatewayConfigImport,
} from '../../shared/gateway-config';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly problem: ApiError,
  ) {
    super(displayMessage(errorMessage(problem)));
    this.name = 'HttpError';
  }
  get authenticationRequired() {
    if (this.problem.code === 'INVALID_CREDENTIALS' || this.problem.code === 'REAUTH_REQUIRED')
      return false;
    return this.status === 401 || this.status === 403 || this.problem.code === 'AUTH_REQUIRED';
  }
}

// Bound interactive reads independently of long-running operations.
export const workspaceReadTimeout = 10_000;
const requestTimeout = 35_000;

export async function request<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
  onProgress?: () => void,
): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    ...(path.startsWith('/api/auth/') ||
    path.startsWith('/api/settings/password-mode/') ||
    path === '/api/instructions/instance' ||
    /^\/api\/threads\/[^/]+\/instructions(?:\/effective)?$/.test(path) ||
    path.endsWith('/delegations') ||
    path.includes('/delegations?') ||
    path === '/api/teams' ||
    path.startsWith('/api/teams/') ||
    path === '/api/settings/mcp/reload'
      ? ({ cache: 'no-store', mode: 'same-origin', redirect: 'error' } as const)
      : {}),
    headers:
      body === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: signal ?? AbortSignal.timeout(requestTimeout),
  });
  // The HTML gate is selected at startup. A confirmed mode change needs a
  // fresh document, including in other tabs. Never replay the original body.
  const mode = response.headers.get('X-Covro-Auth-Mode');
  if ((mode === 'local' && passwordMode) || (mode === 'password' && !passwordMode)) {
    window.location.reload();
    throw new DOMException('Access mode changed', 'AbortError');
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    // A gateway timeout page is recoverable. A successful HTML redirect may be a login.
    if (body === undefined && response.status >= 500)
      throw new HttpError(response.status, { code: 'UNAVAILABLE', message: response.statusText });
    throw new HttpError(response.status === 200 ? 401 : response.status, {
      code: 'AUTH_REQUIRED',
      message: message('errors:your_login_expired_or_the_gateway_returned_a'),
    });
  }
  // Preserve fetch's JSON decoder and backpressure. Only snapshot reads opt
  // into observing body progress, with no additional copy of the full payload.
  const json =
    onProgress && response.ok && response.body
      ? new Response(
          response.body.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, stream) {
                if (chunk.byteLength) onProgress();
                stream.enqueue(chunk);
              },
            }),
            { signal },
          ),
        )
      : response;
  const data: unknown = await json.json();
  if (!response.ok) {
    const problem =
      data && typeof data === 'object' && 'error' in data
        ? (data as { error: ApiError }).error
        : undefined;
    if (path !== '/api/auth/status') checkSessionResponse(response.status, problem?.code);
    throw new HttpError(
      response.status,
      problem ?? {
        code: 'HTTP_ERROR',
        message: message('errors:request_failed', { v0: response.status }),
      },
    );
  }
  return data as T;
}

/** An oversized latest turn is returned intact. Keep the normal deadline
 * for a silent server or stalled link, and bound even a trickling response. */
async function threadSnapshot(threadId: string, signal?: AbortSignal) {
  const deadline = new AbortController();
  const timeout = () => deadline.abort(new DOMException('Snapshot timed out', 'TimeoutError'));
  const stop = setTimeout(timeout, requestTimeout);
  let idle = setTimeout(timeout, workspaceReadTimeout);
  const combined = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  try {
    return await request<{ data: ThreadView; cursor: import('../../shared/types').Cursor }>(
      `/api/threads/${encodeURIComponent(threadId)}/snapshot`,
      undefined,
      combined,
      () => {
        clearTimeout(idle);
        idle = setTimeout(timeout, workspaceReadTimeout);
      },
    );
  } catch (error) {
    combined.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(idle);
    clearTimeout(stop);
  }
}

export const api = {
  globalDefaults: (signal?: AbortSignal) =>
    request<import('../../shared/global-defaults').GlobalDefaultsSnapshot>(
      '/api/settings/defaults',
      undefined,
      signal,
    ),
  saveGlobalDefaults: (input: import('../../shared/global-defaults').SaveGlobalDefaultsInput) =>
    request<import('../../shared/types').ModelDefaultsResult>('/api/settings/defaults', input),
  globalInstructions: (signal?: AbortSignal) =>
    request<import('../../shared/global-instructions').GlobalInstructions>(
      '/api/instructions/global',
      undefined,
      signal,
    ),
  saveGlobalInstructions: (
    input: import('../../shared/global-instructions').SaveGlobalInstructions,
  ) =>
    request<import('../../shared/global-instructions').GlobalInstructions>(
      '/api/instructions/global',
      input,
    ),
  projectPath: (path: string, directory?: string) =>
    request<{ workDir?: string; path: string }>(
      `/api/project-path?${new URLSearchParams({ path, ...(directory === undefined ? {} : { directory }) })}`,
    ),
  reloadMcp: (threadId?: string) =>
    request<McpReloadResult>('/api/settings/mcp/reload', { threadId } satisfies McpReloadRequest),
  gatewayConfig: () => request<GatewayConfigSnapshot>('/api/config'),
  saveGatewayConfig: (revision: string, config: GatewayConfig) =>
    request<GatewayConfigSnapshot>('/api/config', { revision, config }),
  importGatewayConfig: (config: unknown) =>
    request<GatewayConfigImport>('/api/config/import', { config }),
  exportGatewayConfig: () => request<GatewayConfig>('/api/config/export'),
  historyCacheContext: (signal?: AbortSignal) =>
    request<{ scope: string; preferenceScope?: string }>(
      '/api/history-cache-context',
      undefined,
      signal,
    ),
  system: (signal?: AbortSignal) => request<SystemInfo>('/api/system', undefined, signal),
  accountUsage: () =>
    request<import('../../shared/account-usage').AccountUsage>('/api/account/usage'),
  runtimeSettings: (projectId: string) =>
    request<RuntimeSettings>(`${scopeApi(projectId)}/runtime-settings`),
  projects: (signal?: AbortSignal) => request<ProjectList>('/api/projects', undefined, signal),
  reorderProjects: (input: ReorderProjectsInput) =>
    request<ProjectList>('/api/projects/reorder', input),
  addProject: (input: { path: string; name?: string }) => request<Project>('/api/projects', input),
  projectClones: (signal?: AbortSignal) =>
    request<{ data: ProjectClone[] }>('/api/project-clones', undefined, signal),
  cloneProject: (input: CloneProjectInput) => request<ProjectClone>('/api/project-clones', input),
  projectClone: (id: string) =>
    request<ProjectClone>(`/api/project-clones/${encodeURIComponent(id)}`),
  cancelProjectClone: (id: string) =>
    request<ProjectClone>(`/api/project-clones/${encodeURIComponent(id)}/cancel`, {}),
  registerProjectClone: (id: string) =>
    request<ProjectClone>(`/api/project-clones/${encodeURIComponent(id)}/register`, {}),
  renameProject: (id: string, name: string) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}/rename`, { name }),
  removeProject: (id: string) =>
    request<{ removed: true }>(`/api/projects/${encodeURIComponent(id)}/remove`, {}),
  threads: (projectId: string, cursor?: string, archived = false, signal?: AbortSignal) =>
    request<ThreadSummaryPage>(
      `${scopeApi(projectId)}/threads${archived ? '?archived=true' : ''}${cursor ? `${archived ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : ''}`,
      undefined,
      signal,
    ),
  setThreadNotifications: (threadId: string, enabled: boolean) =>
    request<{ enabled: boolean }>(`/api/threads/${encodeURIComponent(threadId)}/notifications`, {
      enabled,
    }),
  setThreadPinned: (threadId: string, pinned: boolean) =>
    request<ThreadMutationResult>(`/api/threads/${encodeURIComponent(threadId)}/pin`, { pinned }),
  markThreadUnread: (threadId: string) =>
    request<ThreadMutationResult>(`/api/threads/${encodeURIComponent(threadId)}/unread`, {}),
  readTurnCompletion: (threadId: string, turnId: string | null, unreadMarkId?: string) =>
    request<ThreadMutationResult>(`/api/threads/${encodeURIComponent(threadId)}/completion-read`, {
      turnId,
      unreadMarkId,
    }),
  thread: (threadId: string, signal?: AbortSignal) =>
    request<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}`, undefined, signal),
  threadSnapshot,
  approvals: (
    scope: string,
    view: ApprovalView,
    signal: AbortSignal,
    actionId?: string,
    source?: string,
  ) =>
    request<ApprovalSnapshot>(
      `/api/approvals?${new URLSearchParams({ scope, ...(source && { source }), view, ...(actionId && { actionId }) })}`,
      undefined,
      signal,
    ),
  threadAttention: (threadId: string) =>
    request<AttentionRequest[]>(`/api/threads/${encodeURIComponent(threadId)}/attention`),
  pendingQuestions: (threadId: string, cursor: string | null, signal: AbortSignal, retry = false) =>
    request<import('../../shared/pending-questions').PendingQuestionsPage>(
      `/api/threads/${encodeURIComponent(threadId)}/questions${cursor ? `?${new URLSearchParams({ cursor })}` : retry ? '?retry=true' : ''}`,
      undefined,
      signal,
    ),
  locateQuestion: (
    threadId: string,
    question: import('../../shared/pending-questions').PendingQuestion,
    signal: AbortSignal,
    verify = false,
  ) =>
    request<import('../../shared/pending-questions').QuestionLocation>(
      `/api/threads/${encodeURIComponent(threadId)}/questions/location?${new URLSearchParams({
        kind: question.target.kind,
        target: question.target.id,
        question: question.id,
        ...(verify ? { verify: 'true' } : {}),
        ...(question.turnId ? { turn: question.turnId } : {}),
      })}`,
      undefined,
      signal,
    ),
  threadHistory: (threadId: string, cursor: string, signal: AbortSignal) =>
    request<ThreadView>(
      `/api/threads/${encodeURIComponent(threadId)}/history?${new URLSearchParams({ cursor })}`,
      undefined,
      signal,
    ),
  threadItem: (
    threadId: string,
    turnId: string,
    itemId: string,
    signal: AbortSignal,
    image?: number,
  ) =>
    request<ItemView>(
      `/api/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/items/${encodeURIComponent(itemId)}${image === undefined ? '' : '?image=' + image}`,
      undefined,
      signal,
    ),
  threadChanges: (threadId: string, turnId: string, signal: AbortSignal, itemId?: string) =>
    request<{
      text?: string;
      changes?: import('../../shared/types').FileChange[];
      truncated: boolean;
    }>(
      `/api/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/changes${itemId ? '?' + new URLSearchParams({ itemId }) : ''}`,
      undefined,
      signal,
    ),
  threadMetadata: (threadId: string, signal?: AbortSignal) =>
    request<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}/metadata`, undefined, signal),
  previewFile: (threadId: string, path: string, signal: AbortSignal) =>
    request<TextFile>(localPreviewUrl(threadId, path), undefined, signal),
  operation: (id: string, signal?: AbortSignal) =>
    request<Operation>(`/api/operations/${encodeURIComponent(id)}`, undefined, signal),
  submit: (path: string, body: object, signal?: AbortSignal) =>
    request<Operation>(
      path,
      body,
      signal && AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]),
    ),
};
