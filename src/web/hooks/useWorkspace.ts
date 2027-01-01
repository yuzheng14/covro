import { restoreImages } from '../lib/thread-history';
import { t } from '../i18n';
import { isActive } from '../components/Status';
import { UNASSIGNED_SCOPE, scopeKey, scopeApi } from '../../shared/workspace-scope';
import { errorMessage } from '../lib/error-message';
import { message } from '../i18n/messages';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  ActionResolution,
  Cursor,
  Operation,
  Project,
  ProjectList,
  ReorderProjectsInput,
  Settings,
  ModelDefaultsResult,
  SystemInfo,
  ThreadSummary,
  ThreadMutationResult,
  ThreadView,
} from '../../shared/types';
import { completedTurnId, toThreadSummary } from '../../shared/thread-summary';
import { messageSender, useMessageOutbox } from './useMessageOutbox';
import { MessagePosts } from '../lib/message-posts';
import { bubble, intent, matchesReceipt, type Outgoing } from '../lib/message-outbox';
import { parseQuestionReplies } from '../../shared/async-questions';
import { submittedUserMessage } from '../../shared/user-message';
import { messageConfirmed, withPendingMessages } from '../lib/pending-user-messages';
import type { PendingUserMessage } from '../../shared/types';
import { api, HttpError, request, workspaceReadTimeout } from '../lib/api';
import { pendingSettings, type SaveModelDefaults } from '../lib/settings';
import { notifyDefaultsChanged } from './useRuntimeDefaults';
import { readSessionSettings, saveSessionSettings } from '../lib/session-settings';
import {
  blocksTarget,
  blocksMessage,
  canDiscardMissingOperation,
  isSettled,
  isUnconfirmedSteer,
  operationLookupError,
  operationThreadId,
  readOperations,
  saveOperations,
  type SavedOperation,
  type ThreadMutation,
} from '../lib/operations';
import { ThreadStream, type ConnectionState } from '../lib/realtime';
import { readableError } from '../lib/utils';
import { operationNeedsCompatibilityConfirmation } from '../lib/compatibility';
import { SystemSnapshotGuard } from '../lib/system';
import { ProjectThreadsStore } from '../lib/project-threads';
import { readThreadPage } from '../lib/thread-pagination';
import { HistoryCache } from '../lib/history-cache';
import { ThreadListCache } from '../lib/thread-list-cache';
import { useApprovals } from './useApprovals';
import { useDeviceCacheScope } from './useDeviceCacheScope';
import type { NotificationTarget } from '../lib/notification-navigation';
import { useBrowserNotifications } from './useBrowserNotifications';
import { ConversationDrafts, type DraftSubmission } from '../lib/conversation-drafts';
import { useUpgradeReloadState } from '../lib/upgrade-reload';
import { useLocalSubmissions, type AnswerForm } from './useLocalSubmissions';
import { useQuestionSkips, type QuestionSkip } from './useQuestionSkips';

function loadError(problem: unknown) {
  if (problem instanceof HttpError) return readableError(problem);
  return message(
    problem instanceof Error && problem.name === 'TimeoutError'
      ? 'workspace:load_timeout'
      : 'workspace:load_failed',
  );
}

function preferredProject() {
  try {
    return localStorage.getItem('codex-web.project') ?? '';
  } catch {
    return '';
  }
}

export function useWorkspace() {
  const [{ data: projects, unassignedIndex }, setProjects] = useState<ProjectList>({ data: [] });
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const projectsLoadedRef = useRef(false);
  const projectRevision = useRef(0);
  const projectRead = useRef<AbortController>(undefined);
  const [projectsError, setProjectsError] = useState<string>();
  const [systemError, setSystemError] = useState<string>();
  const [projectId, setActiveProjectId] = useState(preferredProject);
  const projectsRef = useRef<Project[]>([]);
  const [operations, setOperations] = useState<SavedOperation[]>(readOperations);
  const operationsRef = useRef(operations);
  const {
    byThread: questionSkips,
    enqueue: enqueueQuestionSkip,
    update: updateQuestionSkip,
  } = useQuestionSkips(operations);
  const projectStore = useRef(new ProjectThreadsStore(operations));
  const [archiveView, setArchiveView] = useState(false);
  const listBatch = useRef<{ queued: Set<string>; reading: Set<string> } | undefined>(undefined);
  const [projectThreads, setProjectThreads] = useState(projectStore.current.snapshot);
  const [thread, setThread] = useState<ThreadView>();
  const [threadReadFailure, setThreadReadFailure] = useState<{
    id: string;
    status: number;
    message: string;
  }>();
  const [browserOffline, setBrowserOffline] = useState(!navigator.onLine);
  const [reconnecting, setReconnecting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryFeedback = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [selectedId, setSelectedId] = useState<string>();
  const [entryMarkId, setEntryMarkId] = useState<string>();
  const [notificationTarget, setNotificationTarget] = useState<{
    threadId: string;
    projectId: string;
    target: NotificationTarget;
    state?: 'checking' | 'unavailable' | 'failed' | 'missing';
  }>();
  const agentRead = useRef<AbortController | undefined>(undefined);
  const clearNotificationTarget = useCallback(() => {
    agentRead.current?.abort();
    setNotificationTarget(undefined);
  }, []);
  useEffect(() => () => agentRead.current?.abort(), []);
  const notificationFailed = useCallback((state: 'missing' | 'unavailable' | 'failed') => {
    setNotificationTarget((current) => current && { ...current, state });
  }, []);
  const selectedRef = useRef<string | undefined>(undefined);
  const selectedThreadRef = useRef<ThreadView | undefined>(undefined);
  const selectionsRef = useRef<Record<string, string>>({});
  const [system, setSystem] = useState<SystemInfo>();
  const systemSnapshotGuard = useRef(new SystemSnapshotGuard());
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [error, setError] = useState<string>();
  const [errorThreadId, setErrorThreadId] = useState<string>();
  const errorOperation = useRef<string | undefined>(undefined);
  const [errorDetails, setErrorDetails] = useState<unknown>();
  const [authRequired, setAuthRequired] = useState(false);
  const { cacheScope, preferenceScope } = useDeviceCacheScope(
    authRequired || connection === 'authenticationRequired',
    connection,
    projects,
    system,
  );
  const listCache = useMemo(
    () => (cacheScope ? new ThreadListCache(cacheScope) : undefined),
    [cacheScope],
  );
  const persistedLists = useMemo(() => new Map<string, ThreadSummary[]>(), [listCache]);
  const listCacheRef = useRef(listCache);
  const listReads = useRef(new Map<string, AbortController>());
  listCacheRef.current = listCache;
  const cacheProjects = JSON.stringify([
    UNASSIGNED_SCOPE,
    ...projects.filter((project) => project.available).map((project) => project.id),
  ]);
  useLayoutEffect(() => {
    // A changed or no longer confirmed identity must not keep another scope's reading rows.
    if (projectStore.current.discardCached()) setProjectThreads(projectStore.current.snapshot);
  }, [listCache]);
  useEffect(() => {
    let active = true;
    const store = projectStore.current;
    for (const id of JSON.parse(cacheProjects) as string[])
      void listCache?.read(id, archiveView).then((rows) => {
        if (
          active &&
          rows &&
          (id === UNASSIGNED_SCOPE ||
            projectsRef.current.some((project) => project.id === id && project.available)) &&
          store.restoreCached(id, rows)
        )
          setProjectThreads(store.snapshot);
      });
    return () => {
      active = false;
    };
  }, [listCache, cacheProjects, archiveView]);
  useEffect(() => {
    if (!listCache) return;
    // Coalesce overview bursts and keep optimistic intents out of persistent snapshots.
    const timer = setTimeout(() => {
      for (const id of JSON.parse(cacheProjects) as string[]) {
        const page = projectStore.current.snapshot[id];
        const rows = projectStore.current.cacheRows(id);
        const key = `${id}:${archiveView}`;
        if (rows && page?.loaded && persistedLists.get(key) !== rows) {
          persistedLists.set(key, rows);
          void listCache.write(id, archiveView, rows);
        }
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [listCache, persistedLists, cacheProjects, archiveView, projectThreads]);
  const [busy, setBusy] = useState<string[]>([]);
  const busyRef = useRef(new Set<string>());
  const activeSkipPosts = useRef(new Set<string>());
  const streamRef = useRef<ThreadStream | undefined>(undefined);
  const projectRef = useRef(projectId);
  const [settingsByScope, setSettingsByScope] = useState(readSessionSettings);
  const settingsRef = useRef<Record<string, Settings>>(settingsByScope);
  const liveSettingsQueue = useRef(new Map<string, Promise<unknown>>());
  const conversationDrafts = useRef(new ConversationDrafts());

  const firstMessagesRef = useRef(new Set<string>());
  const [firstMessages, setFirstMessages] = useState<string[]>([]);
  useEffect(() => saveSessionSettings(settingsByScope), [settingsByScope]);
  useUpgradeReloadState(
    'workspace',
    () => ({ settings: settingsRef.current, keys: conversationDrafts.current.snapshotKeys() }),
    (saved) => {
      conversationDrafts.current.restoreKeys(saved.keys);
      settingsRef.current = { ...saved.settings, ...settingsRef.current };
      setSettingsByScope(settingsRef.current);
    },
  );
  const navigationRevision = useRef(0);
  const mutationNavigation = useRef(
    new Map<
      string,
      {
        projectId: string;
        threadId: string;
        revision: number;
        archived: boolean;
        left: boolean;
      }
    >(),
  );
  const detailReadSequence = useRef(0);
  const metadataCheck = useRef<{ id: string; controller: AbortController }>(undefined);
  const selectionRestoreRef = useRef<number | undefined>(undefined);
  const [restoringSelection, setRestoringSelection] = useState(false);
  const getProjectSettings = useCallback(
    (id: string) => settingsRef.current[`project:${id}`] ?? {},
    [],
  );
  const setSettings = useCallback((next: Settings) => {
    const scope = selectedRef.current
      ? `thread:${selectedRef.current}`
      : `project:${projectRef.current}`;
    settingsRef.current = { ...settingsRef.current, [scope]: next };
    setSettingsByScope(settingsRef.current);
  }, []);

  const report = useCallback((problem: unknown, threadId?: string, operationId?: string) => {
    if (problem instanceof HttpError && problem.authenticationRequired) {
      setAuthRequired(true);
      return;
    }
    errorOperation.current = operationId;
    setError(readableError(problem));
    setErrorThreadId(threadId);
    setErrorDetails(problem instanceof HttpError ? problem.problem.details : undefined);
  }, []);
  const reportReadFailure = useCallback((id: string, problem: unknown) => {
    if (problem instanceof HttpError && problem.authenticationRequired) {
      setAuthRequired(true);
      return;
    }
    setThreadReadFailure({
      id,
      status: problem instanceof HttpError ? problem.status : 0,
      message: loadError(problem),
    });
  }, []);
  const approvals = useApprovals(
    projectId,
    projectsLoaded &&
      connection === 'connected' &&
      !authRequired &&
      system?.ready &&
      system.authenticated !== false
      ? system.codexEpoch
      : undefined,
    report,
    thread?.id === selectedId ? selectedId : undefined,
  );
  const refreshApprovals = approvals.refresh;
  const refreshSystem = useCallback(async () => {
    const read = systemSnapshotGuard.current.beginRead();
    try {
      const next = await api.system(AbortSignal.timeout(workspaceReadTimeout));
      if (systemSnapshotGuard.current.canApplyRead(read)) {
        setSystemError(undefined);
        setSystem(next);
        return next;
      }
    } catch (problem) {
      if (!systemSnapshotGuard.current.canApplyRead(read)) return;
      if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
      else setSystemError(loadError(problem));
    }
  }, [report]);
  const track = useCallback((update: (previous: SavedOperation[]) => SavedOperation[]) => {
    const next = update(operationsRef.current);
    if (next === operationsRef.current) return;
    operationsRef.current = next;
    setOperations(next);
    if (!saveOperations(next))
      setError(message('workspace:the_browser_cannot_save_operation_records_keep_this'));
  }, []);
  const { localSubmissions, setLocalSubmissions, answerStorageWarning } = useLocalSubmissions(
    preferenceScope ?? cacheScope,
    authRequired || connection === 'authenticationRequired',
    track,
  );
  const settleSubmission = useCallback(
    (id: string, status: PendingUserMessage['status'], turnId?: string) => {
      setLocalSubmissions((previous) =>
        previous[id]
          ? {
              ...previous,
              [id]: {
                ...previous[id],
                status,
                ...(status === 'failed' ? { recovery: 'local' as const } : {}),
                ...(turnId ? { turnId } : {}),
              },
            }
          : previous,
      );
    },
    [],
  );
  const {
    box,
    revision: outboxRevision,
    posting,
    storageWarning,
  } = useMessageOutbox(
    preferenceScope ?? cacheScope,
    authRequired || connection === 'authenticationRequired',
    track,
  );

  useLayoutEffect(() => {
    if (thread) box.current.observe(thread);
  }, [outboxRevision, thread]);

  const loadProjectThreads = useCallback(
    async (id: string, cursor?: string) => {
      if (
        id !== UNASSIGNED_SCOPE &&
        !projectsRef.current.some((project) => project.id === id && project.available)
      )
        return;
      const store = projectStore.current;
      const previous = store.snapshot[id];
      // React may not have rendered the disabled button yet; guard synchronously as well.
      if (previous?.loading && Boolean(cursor) === Boolean(previous.appending)) return;
      if (cursor && (previous?.loading || previous?.nextCursor !== cursor)) return;
      const archived = store.archived;
      const unverified = new Set(previous?.unverified);
      const knownIds = new Set(
        cursor
          ? previous?.data.filter((thread) => !unverified.has(thread.id)).map((thread) => thread.id)
          : [],
      );
      listReads.current.get(id)?.abort();
      const controller = new AbortController();
      listReads.current.set(id, controller);
      const read = store.beginRead(id, Boolean(cursor));
      setProjectThreads(projectStore.current.snapshot);
      try {
        // Bound the entire filtered-page scan, including response bodies, to one request budget.
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]);
        const page = await readThreadPage({
          projectId: id,
          archived,
          cursor,
          knownIds,
          read: (next) => api.threads(id, next, archived, signal),
          isCurrent: () => store.isCurrent(read),
        });
        controller.signal.throwIfAborted();
        if (page && store.finishRead(read, page)) setProjectThreads(store.snapshot);
      } catch (problem) {
        if (!store.isCurrent(read)) return;
        if (controller.signal.aborted) {
          if (store.failRead(read, message('workspace:load_failed'), cursor))
            setProjectThreads(store.snapshot);
          return;
        }
        const forbidden = problem instanceof HttpError && [401, 403, 404].includes(problem.status);
        if (forbidden) void listCacheRef.current?.remove(id);
        if (store.failRead(read, readableError(problem), cursor, forbidden))
          setProjectThreads(projectStore.current.snapshot);
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
      } finally {
        if (listReads.current.get(id) === controller) listReads.current.delete(id);
      }
    },
    [report],
  );
  const loadProjectThreadLists = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      if (listBatch.current) {
        for (const id of ids)
          if (!listBatch.current.reading.has(id)) listBatch.current.queued.add(id);
        return;
      }

      const batch = { queued: new Set(ids), reading: new Set<string>() };
      listBatch.current = batch;
      const load = async () => {
        while (listBatch.current === batch) {
          const active = projectRef.current;
          const id = batch.queued.has(active) ? active : batch.queued.values().next().value;
          if (id === undefined) {
            if (batch.reading.size === 0) listBatch.current = undefined;
            return;
          }
          batch.queued.delete(id);
          batch.reading.add(id);
          await loadProjectThreads(id);
          batch.reading.delete(id);
        }
      };
      // Share the slots across overview refreshes. A waiting active project gets the next slot.
      for (let slot = 0; slot < 4 && batch.queued.size > 0; slot++) void load();
    },
    [loadProjectThreads],
  );
  const refreshProjectsThreads = useCallback(
    () =>
      loadProjectThreadLists([
        UNASSIGNED_SCOPE,
        ...projectsRef.current.filter((entry) => entry.available).map((entry) => entry.id),
      ]),
    [loadProjectThreadLists],
  );
  const changeArchiveView = useCallback(
    (archived: boolean) => {
      if (!projectStore.current.setArchived(archived)) return;
      listBatch.current = undefined;
      for (const read of listReads.current.values()) read.abort();
      setArchiveView(archived);
      setProjectThreads(projectStore.current.snapshot);
      void refreshProjectsThreads();
    },
    [refreshProjectsThreads],
  );
  const forgetSelection = useCallback((id: string, project: string) => {
    if (selectionsRef.current[project] === id) delete selectionsRef.current[project];
    try {
      if (localStorage.getItem(`codex-web.selected:${project}`) === id)
        localStorage.removeItem(`codex-web.selected:${project}`);
    } catch {
      /* In-memory selections still work when storage is unavailable. */
    }
  }, []);
  const clearSelection = useCallback(() => {
    metadataCheck.current?.controller.abort();
    metadataCheck.current = undefined;
    const id = selectedRef.current;
    if (id) forgetSelection(id, projectRef.current);
    // Invalidate reads started before leaving the conversation.
    navigationRevision.current++;
    detailReadSequence.current++;
    selectedRef.current = undefined;
    selectedThreadRef.current = undefined;
    setSelectedId(undefined);
    setThread(undefined);
    streamRef.current?.select(undefined);
  }, [forgetSelection]);
  const updateSummary = useCallback(
    (summary: ThreadSummary, cursor: Cursor) => {
      if (
        summary.projectId !== null &&
        !projectsRef.current.some((project) => project.id === summary.projectId)
      )
        return;
      if (projectStore.current.applySummary(summary, cursor)) {
        streamRef.current?.observe(summary, cursor);
        setProjectThreads(projectStore.current.snapshot);
        if (summary.archived && !projectStore.current.archived)
          forgetSelection(summary.id, scopeKey(summary.projectId));
      }
    },
    [forgetSelection],
  );
  const changeReadState = useCallback(
    async (
      threadId: string,
      change: 'unread' | { turnId: string | null; unreadMarkId?: string },
    ) => {
      const accept = projectStore.current.guardSummaryResponse(threadId);
      try {
        const { summary, cursor } = await (change === 'unread'
          ? api.markThreadUnread(threadId)
          : api.readTurnCompletion(threadId, change.turnId, change.unreadMarkId));
        if (accept(cursor)) updateSummary(summary, cursor);
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        throw problem;
      }
    },
    [report, updateSummary],
  );
  const updateThread = useCallback(
    (next: ThreadView) => {
      if (
        next.projectId !== null &&
        !projectsRef.current.some((project) => project.id === next.projectId)
      )
        return;
      const first = box.current.takeFirstImages(next);
      if (first) next = restoreImages({ turns: [], pendingMessages: [first] }, next);
      box.current.observe(next);
      // A matching pending row or native item can arrive before the HTTP request
      // finishes. A later transport error must not re-lock this thread.
      const handedOff = (entry: SavedOperation) =>
        entry.browserMessage &&
        entry.target === next.id &&
        !entry.operation &&
        !box.current.operation(entry.clientOperationId) &&
        (next.execution?.operationId !== entry.clientOperationId || next.execution.ended);
      if (operationsRef.current.some(handedOff))
        track((previous) => previous.filter((entry) => !handedOff(entry)));
      setLocalSubmissions((previous) => {
        // A failed server bubble still needs this tab's choice/free-text distinction.
        const owned = new Set(
          next.pendingMessages
            ?.filter(
              (message) => !message.item.questionReplies?.length || message.status === 'submitted',
            )
            .map((message) => message.id),
        );
        const entries = Object.entries(previous).filter(
          ([id, message]) =>
            message.threadId !== next.id || (!owned.has(id) && !messageConfirmed(next, message)),
        );
        return entries.length === Object.keys(previous).length
          ? previous
          : Object.fromEntries(entries);
      });
      if (next.id === selectedRef.current && scopeKey(next.projectId) === projectRef.current) {
        setThreadReadFailure(undefined);
        const previous = selectedThreadRef.current;
        const visible = projectStore.current.project(next);
        const archiveChanged =
          previous?.id === next.id && Boolean(previous.archived) !== Boolean(visible.archived);
        if (archiveChanged && (visible.archived || projectStore.current.archived)) {
          // End the visit when its session leaves this list. The tab that explicitly
          // unarchives switches lists before its receipt and can continue the session.
          clearSelection();
        } else {
          selectedThreadRef.current = next;
          setThread(next);
          changeArchiveView(Boolean(visible.archived));
          if (next.historyVisible) {
            try {
              // Another tab may have discarded this selection while it was empty.
              localStorage.setItem(`codex-web.selected:${scopeKey(next.projectId)}`, next.id);
            } catch {
              /* Preferences are optional. */
            }
          }
        }
      }
      const actionRecords = operationsRef.current.filter(
        (entry) =>
          entry.kind === 'resolve' &&
          next.actions.some((action) => action.actionId === entry.target),
      );
      if (actionRecords.length)
        track((previous) =>
          previous.flatMap((entry) => {
            if (!actionRecords.includes(entry)) return [entry];
            const action = next.actions.find((candidate) => candidate.actionId === entry.target)!;
            if (
              ['responded', 'expired'].includes(action.status) &&
              !busyRef.current.has(`${entry.kind}:${entry.target}`)
            ) {
              if (errorOperation.current === entry.clientOperationId) setError(undefined);
              return [];
            }
            return [
              {
                ...entry,
                context: { threadId: next.id, projectId: next.projectId, title: next.title },
              },
            ];
          }),
        );
      const scope = `thread:${next.id}`;
      const draft = settingsRef.current[scope];
      if (draft && next.runtimeSettings) {
        const pending = pendingSettings(draft, next.runtimeSettings);
        if (Object.keys(pending).length !== Object.keys(draft).length) {
          settingsRef.current = { ...settingsRef.current, [scope]: pending };
          setSettingsByScope(settingsRef.current);
        }
      }
      if (
        next.execution &&
        !next.execution.ended &&
        operationsRef.current.some(
          (entry) =>
            entry.clientOperationId === next.execution?.operationId && !entry.executionKnown,
        )
      ) {
        track((previous) =>
          previous.map((entry) =>
            entry.clientOperationId === next.execution?.operationId
              ? { ...entry, executionKnown: true }
              : entry,
          ),
        );
      }
      if (
        next.execution &&
        !next.execution.ended &&
        !operationsRef.current.some(
          (entry) => entry.clientOperationId === next.execution?.operationId,
        )
      ) {
        const execution = next.execution;
        // A new device can discover a durable execution without possessing the original browser storage.
        track((previous) => [
          ...previous,
          {
            clientOperationId: execution.operationId,
            executionKnown: true,
            kind: 'send',
            target: next.id,
            context: { threadId: next.id, projectId: next.projectId, title: next.title },
            createdAt: Date.now(),
            status: 'unknown',
          },
        ]);
      }
    },
    [track, changeArchiveView, clearSelection],
  );
  const activateProject = useCallback((id: string) => {
    // Change ownership synchronously, before any callbacks can issue project-scoped requests.
    projectRef.current = id;
    setActiveProjectId(id);
    try {
      localStorage.setItem('codex-web.project', id);
    } catch {
      /* Preferences are optional. */
    }
  }, []);
  const selectThread = useCallback(
    async (
      id: string,
      owningProjectId?: string,
      intent: 'visit' | 'restore' | 'recover' = 'visit',
    ) => {
      const restoring = intent === 'restore';
      const revision = navigationRevision.current;
      const read = ++detailReadSequence.current;
      metadataCheck.current?.controller.abort();
      metadataCheck.current = undefined;
      if (!restoring) {
        selectionRestoreRef.current = undefined;
        setRestoringSelection(false);
      }
      setThreadReadFailure(undefined);
      let project =
        owningProjectId ??
        projectStore.current.findProject(id) ??
        (streamRef.current?.cache.get(id)
          ? scopeKey(streamRef.current.cache.get(id)!.data.projectId)
          : undefined);
      // Only a deliberate visit can consume a reminder already present at entry.
      // Never adopt a mark arriving later via a refresh, another tab or a reconnect.
      const entryMark =
        intent === 'visit' && project
          ? projectStore.current.snapshot[project]?.data.find((row) => row.id === id)?.unreadMarkId
          : undefined;
      let loaded: ThreadView | undefined;
      const discardRestoredSelection = () => {
        if (project) {
          delete selectionsRef.current[project];
          try {
            localStorage.removeItem(`codex-web.selected:${project}`);
          } catch {
            /* Preferences are optional. */
          }
        }
        selectedRef.current = undefined;
        selectedThreadRef.current = undefined;
        setSelectedId(undefined);
        setThread(undefined);
        streamRef.current?.select(undefined);
      };
      if (project && restoring) {
        activateProject(project);
        selectedRef.current = id;
        selectedThreadRef.current = undefined;
        setSelectedId(id);
        setThread(undefined);
      }
      if (!project || restoring) {
        // Check remembered selections before subscribing: opening an empty draft
        // would otherwise automatically resume it and put it back into history.
        const controller = new AbortController();
        if (restoring) metadataCheck.current = { id, controller };
        try {
          loaded = await api.threadMetadata(
            id,
            AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
          );
          if (navigationRevision.current !== revision || detailReadSequence.current !== read)
            return;
          if (controller.signal.aborted) return;
          // A rejected first turn stays out of history. After dispatch the gateway
          // owns its retry bubble and the browser outbox has already retired it.
          const checkLocalDraft =
            restoring &&
            loaded.historyVisible === false &&
            !loaded.pendingMessages?.some(
              (m) =>
                m.threadId === id &&
                m.kind === 'start' &&
                m.status === 'failed' &&
                m.recovery === 'server',
            );
          // Metadata can win the race with the authenticated storage scope. A
          // created but unsent first message is still reachable on this device.
          if (checkLocalDraft && !box.current.scope) {
            const outbox = box.current;
            const context = await api.historyCacheContext(
              AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
            );
            if (
              controller.signal.aborted ||
              navigationRevision.current !== revision ||
              detailReadSequence.current !== read ||
              outbox !== box.current
            )
              return;
            if (!outbox.scope) {
              outbox.bind(context.preferenceScope ?? context.scope);
              outbox.load();
            }
          }
          metadataCheck.current = undefined;
          if (project && scopeKey(loaded.projectId) !== project) {
            if (restoring) discardRestoredSelection();
            return;
          }
          project ??= scopeKey(loaded.projectId);
          if (
            checkLocalDraft &&
            !box.current
              .all()
              .some((entry) => entry.threadId === id && entry.project === project) &&
            !operationsRef.current.some((entry) => blocksTarget(entry, id))
          ) {
            discardRestoredSelection();
            return;
          }
          if (restoring) loaded = undefined;
        } catch (problem) {
          if (controller.signal.aborted) return;
          if (navigationRevision.current === revision && detailReadSequence.current === read) {
            if (
              restoring &&
              problem instanceof HttpError &&
              problem.problem.code === 'THREAD_NOT_FOUND' &&
              !operationsRef.current.some((entry) => blocksTarget(entry, id))
            ) {
              metadataCheck.current = undefined;
              discardRestoredSelection();
            } else if (restoring) reportReadFailure(id, problem);
            else report(problem);
          }
          return;
        }
      }
      if (
        project !== UNASSIGNED_SCOPE &&
        !projectsRef.current.some((entry) => entry.id === project)
      )
        return;
      activateProject(project);
      if (restoring || selectedRef.current !== id) setEntryMarkId(entryMark);
      selectedRef.current = id;
      selectionsRef.current[project] = id;
      setSelectedId(id);
      const stream = streamRef.current;
      const cached = stream?.view(id);
      // Archive transitions invalidate previously visited detail independently of sidebar loading.
      if (cached && Boolean(cached.archived) !== projectStore.current.archived) stream?.forget(id);
      stream?.select(id, project === UNASSIGNED_SCOPE ? null : project);
      const initial = stream?.view(id);
      selectedThreadRef.current = initial;
      setThread(initial);
      if (initial) updateThread(initial);
      try {
        localStorage.setItem(`codex-web.selected:${project}`, id);
      } catch {
        /* Preferences are optional. */
      }
    },
    [activateProject, report, reportReadFailure, updateThread],
  );
  const restoreThread = useCallback(
    (id: string, project: string) => {
      const pending = selectThread(id, project, 'restore');
      const read = detailReadSequence.current;
      selectionRestoreRef.current = read;
      setRestoringSelection(true);
      return pending.finally(() => {
        if (selectionRestoreRef.current !== read) return;
        selectionRestoreRef.current = undefined;
        setRestoringSelection(false);
      });
    },
    [selectThread],
  );
  const selectProject = useCallback(
    (id: string, restore = false) => {
      metadataCheck.current?.controller.abort();
      metadataCheck.current = undefined;
      activateProject(id);
      detailReadSequence.current++;
      selectedRef.current = undefined;
      selectedThreadRef.current = undefined;
      setSelectedId(undefined);
      setThread(undefined);
      streamRef.current?.select(undefined);
      let remembered = selectionsRef.current[id];
      try {
        remembered ??= localStorage.getItem(`codex-web.selected:${id}`) ?? undefined;
      } catch {
        /* In-memory selections still work when storage is unavailable. */
      }
      if (!restore) {
        delete selectionsRef.current[id];
        try {
          localStorage.removeItem(`codex-web.selected:${id}`);
        } catch {
          /* Preferences are optional. */
        }
      }
      if (restore && id && remembered) {
        void restoreThread(remembered, id);
        return;
      }
      selectionRestoreRef.current = undefined;
      setRestoringSelection(false);
    },
    [activateProject, restoreThread],
  );
  const applyProjects = useCallback(
    (snapshot: ProjectList, refreshLists = false) => {
      const { data } = snapshot;
      const initial = !projectsLoadedRef.current;
      const ids = new Set([UNASSIGNED_SCOPE, ...data.map((entry) => entry.id)]);
      const removed = projectsRef.current.filter((entry) => !ids.has(entry.id));
      if (removed.length > 0) {
        if (!ids.has(projectRef.current)) {
          navigationRevision.current++;
          detailReadSequence.current++;
        }
        for (const project of removed) {
          listReads.current.get(project.id)?.abort();
          projectStore.current.removeProject(project.id);
          void listCacheRef.current?.remove(project.id);
          streamRef.current?.removeProject(project.id);
        }
        setProjectThreads(projectStore.current.snapshot);
      }
      const added = data.filter(
        (entry) =>
          entry.available &&
          !projectsRef.current.some((project) => project.id === entry.id && project.available),
      );
      projectsRef.current = data;
      setProjectsError(undefined);
      setProjects(snapshot);
      const preferred = projectRef.current;
      if (initial || !ids.has(preferred)) {
        selectProject(
          ids.has(preferred)
            ? preferred
            : (data.find((entry) => entry.available)?.id ?? data[0]?.id ?? UNASSIGNED_SCOPE),
          initial,
        );
      }
      projectsLoadedRef.current = true;
      setProjectsLoaded(true);
      if (initial || refreshLists) void refreshProjectsThreads();
      else void loadProjectThreadLists(added.map((project) => project.id));
    },
    [loadProjectThreadLists, refreshProjectsThreads, selectProject],
  );
  const refreshProjects = useCallback(
    async (refreshLists = false) => {
      // Share startup, manual and reconnect reads. A mutation always needs its own fresh read.
      if (refreshLists && projectRead.current && !projectRead.current.signal.aborted) return;
      projectRead.current?.abort();
      const controller = new AbortController();
      projectRead.current = controller;
      setProjectsError(undefined);
      const revision = projectRevision.current;
      try {
        const snapshot = await api.projects(
          AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
        );
        if (controller.signal.aborted) return;
        if (revision === projectRevision.current) applyProjects(snapshot, refreshLists);
        else if (refreshLists) void refreshProjectsThreads();
      } catch (problem) {
        if (controller.signal.aborted) return;
        if (revision === projectRevision.current) {
          if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
          else setProjectsError(loadError(problem));
        }
        if (
          refreshLists &&
          projectsLoadedRef.current &&
          !(problem instanceof HttpError && problem.authenticationRequired)
        )
          refreshProjectsThreads();
      } finally {
        if (projectRead.current === controller) projectRead.current = undefined;
      }
    },
    [applyProjects, refreshProjectsThreads, report],
  );
  const settleMutation = useCallback(
    (id: string, result?: ThreadMutationResult, rollback = !result) => {
      const summary = projectStore.current.settleMutation(id, result);
      setProjectThreads(projectStore.current.snapshot);
      // Force the selected detail to re-project after removing its local mutation.
      setThread((previous) =>
        previous && summary?.id === previous.id
          ? { ...previous, archived: summary.archived, title: summary.title }
          : previous
            ? { ...previous }
            : previous,
      );
      const navigation = mutationNavigation.current.get(id);
      mutationNavigation.current.delete(id);
      if (
        rollback &&
        navigation &&
        navigation.projectId === projectRef.current &&
        navigation.revision === navigationRevision.current
      ) {
        if (navigation.left && !selectedRef.current)
          void selectThread(navigation.threadId, navigation.projectId, 'recover');
        else if (selectedRef.current === navigation.threadId)
          changeArchiveView(navigation.archived);
      }
    },
    [selectThread, changeArchiveView],
  );

  const refreshThread = useCallback(
    async (expectedId?: string) => {
      const id = selectedRef.current;
      const stream = streamRef.current;
      if (!id || !stream || (expectedId && id !== expectedId)) return;
      // Never subscribe a remembered (possibly empty) session before checking its metadata.
      if (metadataCheck.current?.id === id) {
        if (selectionRestoreRef.current === undefined) await restoreThread(id, projectRef.current);
        return;
      }
      setThreadReadFailure(undefined);
      stream.select(id, projectRef.current === UNASSIGNED_SCOPE ? null : projectRef.current);
      await stream.refresh(id);
    },
    [restoreThread],
  );
  const refreshAfterResume = useCallback(
    (id: string, receipt?: Operation) => streamRef.current?.refreshAfterResume(id, receipt),
    [],
  );
  const [messagePosts] = useState(() => new MessagePosts());
  const applyOperation = useCallback(
    (operation: Operation) => {
      // Native history can retire the outbox copy before its live receipt arrives.
      messagePosts.receive(operation);
      const known = operationsRef.current.find(
        (entry) => entry.clientOperationId === operation.clientOperationId,
      );
      if (!known) return;
      const local = box.current.operation(operation.clientOperationId);
      if (local && !matchesReceipt(local, operation)) return;
      if (
        known.questionReply &&
        (operation.target !== known.target ||
          operation.kind !== (known.kind === 'steer' ? 'turn.steer' : 'turn.start'))
      )
        return;
      // HTTP reads and live receipts can finish out of order. Terminal evidence is monotonic.
      if (
        known.operation &&
        (known.operation.updatedAt > operation.updatedAt ||
          (known.operation.status === 'acknowledged' && operation.status !== 'acknowledged') ||
          (known.operation.status === 'dispatching' && operation.status === 'accepted') ||
          (known.operation.execution?.ended && !operation.execution?.ended) ||
          (known.operation.reconciliation && !operation.reconciliation))
      )
        return;
      if (known.questionReply && operation.status === 'failed') void refreshThread(known.target);
      if (local) {
        // Bridge a receipt that arrives before the native or pending snapshot.
        // Drop the durable body now, and never offer replay for this copy.
        if (local.threadId && operation.status === 'acknowledged') {
          const submitted = bubble(local);
          setLocalSubmissions((previous) => ({
            ...previous,
            [local.id]: { ...submitted, status: 'submitted' },
          }));
        }
        box.current.receive(operation);
        if (
          local.threadId &&
          (operation.status === 'failed' ||
            operation.status === 'acknowledged' ||
            operation.status === 'unknown')
        ) {
          void refreshThread(local.threadId);
        }
      }
      if (
        known.questionSkipIds &&
        (operation.status === 'acknowledged' ||
          operation.status === 'failed' ||
          operation.status === 'unknown')
      ) {
        updateQuestionSkip(
          known.target,
          { clientOperationId: known.clientOperationId, questionIds: known.questionSkipIds },
          operation.reconciliation && operation.status === 'unknown' ? 'failed' : operation.status,
          (operation.result as { questionIds?: string[] } | undefined)?.questionIds,
        );
        if (isSettled(operation)) void refreshThread(known.target);
      }
      const turnId = (operation.result as { turnId?: string } | undefined)?.turnId;
      settleSubmission(
        operation.clientOperationId,
        operation.status === 'acknowledged'
          ? 'submitted'
          : operation.status === 'failed'
            ? 'failed'
            : operation.status === 'unknown'
              ? 'unknown'
              : 'submitting',
        turnId,
      );
      if (known.mutation && (isSettled(operation) || operation.reconciliation))
        settleMutation(
          operation.clientOperationId,
          operation.status === 'acknowledged'
            ? (operation.result as ThreadMutationResult)
            : undefined,
          operation.status === 'failed',
        );
      const draft = conversationDrafts.current.apply(operation);
      if (draft?.created) {
        const { id, projectId, settings } = draft.created;
        const projectScope = `project:${projectId}`;
        const next = { ...settingsRef.current, [`thread:${id}`]: settings };
        // Only consume the model choice owned by this creation, never another draft's edits.
        if (next[projectScope] === settings) {
          const remaining = { ...settings };
          delete remaining.model;
          delete remaining.reasoningEffort;
          next[projectScope] = remaining;
        }
        settingsRef.current = next;
        setSettingsByScope(settingsRef.current);
      }
      if (known.lookupError)
        setError((previous) => (previous === known.lookupError?.message ? undefined : previous));
      track((previous) =>
        previous.map((entry) =>
          entry.clientOperationId === operation.clientOperationId
            ? {
                ...entry,
                status: operation.status,
                operation,
                error: operation.error ? errorMessage(operation.error) : undefined,
                lookupError: undefined,
                ...(operation.reconciliation ? { mutation: undefined } : {}),
              }
            : entry,
        ),
      );
      if (
        operation.status === 'failed' &&
        operation.error?.code !== 'THREAD_IN_USE' &&
        !(
          (known.browserMessage || known.questionReply) &&
          operation.error?.code === 'TURN_CONFLICT'
        ) &&
        known.kind !== 'reconcile' &&
        !known.questionSkipIds
      ) {
        errorOperation.current = operation.clientOperationId;
        setErrorThreadId(operationThreadId(known));
        setError(
          known.kind === 'saveModelDefaults'
            ? message('settings:modelDefaultsFailed')
            : ((operation.error ? errorMessage(operation.error) : undefined) ??
                message('workspace:operation_failed_check_details')),
        );
        setErrorDetails(operation.error?.details);
      }
      if (operation.status === 'acknowledged') {
        // Recovery can finish before the initial project list restores the selected thread.
        // Keep the durable navigation intent until that selection can be checked safely.
        if (
          (!projectsLoadedRef.current || selectionRestoreRef.current !== undefined) &&
          known.navigateToResult &&
          (known.kind === 'create' || known.kind === 'fork')
        )
          return;
        if (known.kind === 'confirmCompatibility') void refreshSystem();
        if (known.kind === 'saveModelDefaults') {
          const saved = operation.result as ModelDefaultsResult | undefined;
          if (saved?.status === 'ok' || saved?.status === 'okOverridden') notifyDefaultsChanged();
        }
        const result = operation.result as
          { threadId?: string; id?: string; thread?: { id?: string } } | undefined;
        const id =
          result?.threadId ??
          result?.thread?.id ??
          (known.kind === 'create' ? result?.id : undefined);
        if ((known.kind === 'create' || known.kind === 'fork') && id) {
          const project = known.projectId ?? (known.kind === 'create' ? known.target : undefined);
          if (project) void loadProjectThreads(project);
          if (
            known.navigateToResult &&
            (known.navigationSource?.projectId ?? project) === projectRef.current &&
            (known.kind === 'create' ||
              (known.navigationSource
                ? (known.navigationSource.threadId ?? undefined)
                : known.target) === selectedRef.current)
          ) {
            void selectThread(id, project, 'recover');
          }
        }
      }
      if (isSettled(operation)) {
        if (operation.status !== 'failed' && errorOperation.current === operation.clientOperationId)
          setError(undefined);
        track((previous) =>
          previous.filter((entry) => entry.clientOperationId !== operation.clientOperationId),
        );
      }
    },
    [
      messagePosts,
      refreshSystem,
      selectThread,
      track,
      loadProjectThreads,
      settleMutation,
      settleSubmission,
      updateQuestionSkip,
      refreshThread,
    ],
  );

  useEffect(() => {
    // Restore pending thread projections after a reload, using real metadata as their baseline.
    for (const entry of operationsRef.current) {
      if (!entry.mutation) continue;
      void api
        .threadMetadata(entry.target)
        .then((detail) => {
          projectStore.current.seedMutation(entry.clientOperationId, toThreadSummary(detail));
          setProjectThreads(projectStore.current.snapshot);
        })
        .catch(report);
    }
  }, [report]);

  useEffect(() => {
    if (!projectsLoaded) return;
    for (const entry of operationsRef.current) {
      if (entry.operation?.status === 'acknowledged') applyOperation(entry.operation);
    }
  }, [projectsLoaded, restoringSelection, applyOperation]);

  const recordLookupError = useCallback(
    (entry: SavedOperation, problem: unknown) => {
      const lookupError = operationLookupError(problem);
      let applied = false;
      track((previous) =>
        previous.map((current) => {
          // A late failed read must not overwrite a receipt received through POST or WebSocket.
          if (
            current.clientOperationId !== entry.clientOperationId ||
            current.operation !== entry.operation
          )
            return current;
          applied = true;
          return { ...current, lookupError };
        }),
      );
      return applied ? lookupError.message : undefined;
    },
    [track],
  );
  // A missing steer has no execution of its own. Keep its lookup independent of
  // system/history reads and of the receipt batch for long-running executions.
  const checkSteer = useCallback(
    async (id: string) => {
      const entry = operationsRef.current.find((current) => current.clientOperationId === id);
      const key = `lookup:${id}`;
      if (!entry || !isUnconfirmedSteer(entry) || busyRef.current.has(key)) return;
      busyRef.current.add(key);
      setBusy([...busyRef.current]);
      try {
        const receipt = await api.operation(id, AbortSignal.timeout(5_000));
        if (
          receipt.clientOperationId !== id ||
          receipt.target !== entry.target ||
          receipt.kind !== 'turn.steer'
        )
          throw new Error('Invalid steer receipt');
        applyOperation(receipt);
        return receipt;
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        recordLookupError(entry, problem);
      } finally {
        busyRef.current.delete(key);
        setBusy([...busyRef.current]);
      }
    },
    [applyOperation, recordLookupError, report],
  );
  const operationRefresh = useRef<Promise<void> | undefined>(undefined);
  const executionChecks = useRef(new Map<string, number>());
  const refreshExecutionReceipts = useCallback(
    async (force = false): Promise<void> => {
      if (operationRefresh.current) {
        await operationRefresh.current;
        if (force) return refreshExecutionReceipts(true);
        return;
      }
      const refreshing = (async () => {
        const threads = new Map<string, Promise<void>>();
        await Promise.all(
          operationsRef.current.map(async (entry) => {
            if (isUnconfirmedSteer(entry)) return;
            // A browser identity is saved before POST; it may not have reached the gateway yet.
            if (
              entry.questionSkipIds
                ? activeSkipPosts.current.has(entry.clientOperationId)
                : busyRef.current.has(`${entry.kind}:${entry.target}`)
            )
              return;
            try {
              let receipt = await api.operation(entry.clientOperationId);
              applyOperation(receipt);
              const threadId = operationThreadId({ ...entry, operation: receipt });
              if (
                threadId &&
                receipt.execution &&
                !receipt.execution.ended &&
                (force || Date.now() - (executionChecks.current.get(threadId) ?? 0) > 15_000)
              ) {
                let checking = threads.get(threadId);
                if (!checking) {
                  executionChecks.current.set(threadId, Date.now());
                  const stream = streamRef.current;
                  checking = stream?.isWatching(threadId)
                    ? Promise.resolve(stream.refresh(threadId))
                    : api.thread(threadId).then(() => undefined);
                  threads.set(threadId, checking);
                }
                // History may confirm the original execution ended. Fetch its updated receipt afterwards.
                await checking;
                receipt = await api.operation(entry.clientOperationId);
                applyOperation(receipt);
              }
            } catch (problem) {
              if (problem instanceof HttpError && problem.authenticationRequired) {
                report(problem);
                return;
              }
              recordLookupError(entry, problem);
            }
          }),
        );
      })();
      operationRefresh.current = refreshing;
      try {
        await refreshing;
      } finally {
        if (operationRefresh.current === refreshing) operationRefresh.current = undefined;
      }
    },
    [applyOperation, report, recordLookupError],
  );
  const refreshOperations = useCallback(
    (force = false) => {
      for (const entry of operationsRef.current) {
        if (isUnconfirmedSteer(entry)) void checkSteer(entry.clientOperationId);
      }
      return refreshExecutionReceipts(force);
    },
    [checkSteer, refreshExecutionReceipts],
  );
  const loadThreads = useCallback(
    (cursor?: string) => loadProjectThreads(projectRef.current, cursor),
    [loadProjectThreads],
  );

  // Revalidate before selecting: a previous visit or the offline cache can outlive access.
  const openAgentNotice = async (id: string, projectId: string, target: NotificationTarget) => {
    const destination = { threadId: id, projectId, target };
    const revision = navigationRevision.current;
    const canOpen = () =>
      projectId === UNASSIGNED_SCOPE ||
      projectsRef.current.some((project) => project.id === projectId);
    if (!canOpen()) {
      notifications.dismissThreadNotices(id);
      setNotificationTarget({ ...destination, state: 'unavailable' });
      return;
    }
    const controller = new AbortController();
    agentRead.current = controller;
    setNotificationTarget({ ...destination, state: 'checking' });
    try {
      const snapshot = await api.threadSnapshot(
        id,
        AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
      );
      if (controller.signal.aborted) return;
      if (revision !== navigationRevision.current) return clearNotificationTarget();
      if (
        !canOpen() ||
        snapshot.data.id !== id ||
        scopeKey(snapshot.data.projectId) !== projectId
      ) {
        setNotificationTarget({ ...destination, state: 'unavailable' });
        return;
      }
      // Keep a newer stream revision if it raced this read.
      streamRef.current?.cache.apply({ type: 'snapshot', threadId: id, ...snapshot });
      void selectThread(id, projectId);
      setNotificationTarget(destination);
    } catch (problem) {
      if (controller.signal.aborted) return;
      if (revision !== navigationRevision.current) return clearNotificationTarget();
      if (problem instanceof HttpError && problem.authenticationRequired) {
        report(problem);
        return;
      }
      const forbidden = problem instanceof HttpError && [401, 403, 404].includes(problem.status);
      if (forbidden) {
        notifications.dismissThreadNotices(id);
        streamRef.current?.forget(id);
        if (cacheScope) void new HistoryCache(cacheScope).remove(projectId, id);
        if (selectedRef.current === id) clearSelection();
      }
      setNotificationTarget({ ...destination, state: forbidden ? 'unavailable' : 'failed' });
    } finally {
      if (agentRead.current === controller) agentRead.current = undefined;
    }
  };
  const notifications = useBrowserNotifications({
    locatingAgent:
      notificationTarget?.target.kind === 'agent' &&
      (!notificationTarget.state || notificationTarget.state === 'checking'),
    navigationReady: projectsLoaded && !restoringSelection,
    selectedThreadId: selectedId,
    settledThreadId: threadReadFailure?.id ?? thread?.id,
    projectName: (id) =>
      id === UNASSIGNED_SCOPE
        ? t('common:unassigned')
        : projectsRef.current.find((project) => project.id === id)?.name,
    openThread: (id, project, target) => {
      cancelResultNavigation();
      if (target?.kind === 'agent') {
        void openAgentNotice(id, project, target);
        return;
      }
      void selectThread(id, project);
      if (target) setNotificationTarget({ threadId: id, projectId: project, target });
    },
  });
  const { notifyAutomatic, cancelAutomatic, notifyAgent } = notifications;

  useEffect(() => {
    if (authRequired) return;
    let connected = false;
    const refreshOverview = () => {
      if (!navigator.onLine) return;
      void refreshProjects(true);
      void refreshSystem();
    };
    // Attach the overview stream before reading its initial data when possible.
    // HTTP still starts promptly if the socket cannot open.
    const startupFallback = setTimeout(refreshOverview, 150);
    const stream = new ThreadStream({
      connection: (state, manual = false) => {
        setConnection(state);
        setReconnecting(manual);
        setBrowserOffline(!navigator.onLine);
        if (state === 'authenticationRequired') {
          setAuthRequired(true);
          return;
        }
        if (state === 'disconnected' && (connected || !navigator.onLine)) {
          connected = false;
          projectRead.current?.abort();
          listBatch.current = undefined;
          for (const read of listReads.current.values()) read.abort();
          systemSnapshotGuard.current.runtimeEvent();
          metadataCheck.current?.controller.abort();
          if (!projectsLoadedRef.current) setProjectsError(message('workspace:load_failed'));
        }
        if (state === 'connected') {
          connected = true;
          clearTimeout(startupFallback);
          // The socket can open before the new runtime snapshot arrives.
          // Keep the previous account out of the UI across that gap.
          setSystem((previous) =>
            previous?.accountUsage ? { ...previous, accountUsage: undefined } : previous,
          );
          refreshOverview();
          const id = selectedRef.current;
          if (id && !stream.isWatching(id)) void refreshThread(id);
          else if (id) setThreadReadFailure(undefined);
          void refreshOperations(true);
        }
      },
      thread: updateThread,
      readError: reportReadFailure,
      summary: (summary, cursor) => {
        if (summary.notificationsMuted) cancelAutomatic(summary.id);
        refreshApprovals(summary);
        updateSummary(summary, cursor);
      },
      loopActivity: (activity, cursor) => {
        if (projectStore.current.applyLoopActivity(activity, cursor))
          setProjectThreads(projectStore.current.snapshot);
      },
      completion: notifyAutomatic,
      attention: notifyAutomatic,
      agentNotification: (notification) => {
        void notifyAgent(notification);
      },
      refresh: () => {
        refreshApprovals();
        refreshOverview();
        void refreshThread().then(() => refreshOperations(true));
      },
      system: (next) => {
        systemSnapshotGuard.current.runtimeEvent();
        setSystemError(undefined);
        setSystem(next);
      },
      projects: (next) => {
        refreshApprovals();
        projectRevision.current++;
        applyProjects(next);
      },
      operation: applyOperation,
      error: (message) => {
        setError(message);
        setErrorDetails(undefined);
      },
    });
    streamRef.current = stream;
    stream.start();
    if (selectedRef.current && !metadataCheck.current)
      stream.select(
        selectedRef.current,
        projectRef.current === UNASSIGNED_SCOPE ? null : projectRef.current,
      );
    return () => {
      clearTimeout(startupFallback);
      projectRead.current?.abort();
      metadataCheck.current?.controller.abort();
      systemSnapshotGuard.current.runtimeEvent();
      clearTimeout(retryFeedback.current);
      retryFeedback.current = undefined;
      stream.stop();
      streamRef.current = undefined;
    };
  }, [
    authRequired,
    applyOperation,
    refreshApprovals,
    refreshSystem,
    updateThread,
    updateSummary,
    refreshProjects,
    applyProjects,
    notifyAutomatic,
    cancelAutomatic,
    notifyAgent,
    refreshThread,
    refreshOperations,
    reportReadFailure,
  ]);
  useEffect(() => {
    if (authRequired) {
      listBatch.current = undefined;
      for (const read of listReads.current.values()) read.abort();
      setConnection('authenticationRequired');
    }
  }, [authRequired]);
  useEffect(() => {
    if (authRequired) return;
    void refreshOperations();
    const timer = setInterval(() => {
      void refreshOperations();
    }, 4_000);
    const systemTimer = setInterval(() => {
      void refreshSystem();
    }, 30_000);
    return () => {
      clearInterval(timer);
      clearInterval(systemTimer);
    };
  }, [authRequired, refreshOperations, refreshSystem]);

  // A notLoaded notification can outlive the last receipt: recover the selected
  // projection even when there are no saved operations left to drive polling.
  useEffect(() => {
    if (authRequired || !thread?.managed || thread.status !== 'unknown') return;
    void refreshThread();
    const timer = setInterval(() => {
      void refreshThread();
    }, 15_000);
    return () => clearInterval(timer);
  }, [authRequired, thread?.id, thread?.managed, thread?.status, refreshThread]);

  const run = useCallback(
    async (
      kind: string,
      target: string,
      path: string,
      body: object = {},
      draft?: DraftSubmission,
      options?: {
        throwOnError?: boolean;
        forkProjectId?: string;
        questionSkip?: QuestionSkip;
        answerForm?: AnswerForm;
        actionContext?: SavedOperation['context'];
        message?: { entry: Outgoing; previous?: Outgoing; handoff?: () => void };
      },
    ) => {
      if (operationNeedsCompatibilityConfirmation(kind, system)) {
        setError(
          message('workspace:confirm_the_codex_version_compatibility_notice_before_starting'),
        );
        setErrorDetails(undefined);
        return undefined;
      }
      const key = `${kind}:${target}`;
      const submission = options?.message;
      const outbox = box.current;
      const pending = submission?.entry;
      if (
        (kind === 'create' || kind === 'saveModelDefaults') &&
        [...busyRef.current].some((entry) => entry.startsWith('saveModelDefaults:'))
      ) {
        setError(message('common:model_defaults_are_being_saved_wait_before_proceeding'));
        return undefined;
      }
      if (busyRef.current.has(key)) return;
      if (kind === 'resolve' && operationsRef.current.some((entry) => blocksTarget(entry, target)))
        return;
      if (
        (kind === 'archive' || kind === 'rename') &&
        operationsRef.current.some(
          (entry) =>
            (entry.kind === 'archive' || entry.kind === 'rename') && blocksTarget(entry, target),
        )
      )
        return;
      if (
        (kind === 'fork' || kind === 'create' || kind === 'send' || pending) &&
        operationsRef.current.some(
          (entry) =>
            (kind !== 'fork' || entry.kind === 'fork') &&
            (pending
              ? blocksMessage(
                  entry,
                  target,
                  kind === 'steer' ? selectedThreadRef.current?.execution : undefined,
                )
              : blocksTarget(entry, target)),
        )
      )
        return;
      if (submission) {
        if (!outbox.put(submission.entry, submission.previous)) return;
        posting.add(submission.entry.id);
        submission.handoff?.();
      }
      busyRef.current.add(key);
      setBusy([...busyRef.current]);
      const skip = options?.questionSkip;
      if (!skip) {
        setError(undefined);
        setErrorThreadId(undefined);
        setErrorDetails(undefined);
      }
      const clientOperationId =
        (pending ? intent(pending).id : undefined) ??
        skip?.clientOperationId ??
        (draft?.kind === 'create' && draft.creationId ? draft.creationId : crypto.randomUUID());
      if (skip) activeSkipPosts.current.add(clientOperationId);
      if (draft) conversationDrafts.current.track(clientOperationId, draft);
      // Only explicitly submitted question forms are recoverable across reloads.
      if (draft?.kind === 'send') {
        const message = body as import('../../shared/types').TaskMessage & {
          expectedTurnId?: string;
        };
        setLocalSubmissions((previous) => {
          const next = { ...previous };
          const form = options?.answerForm;
          if (form) {
            for (const prior of Object.values(previous))
              if (
                prior.threadId === target &&
                prior.status === 'failed' &&
                prior.form?.itemId === form.itemId &&
                prior.form.sourceTurnId === form.sourceTurnId
              )
                delete next[prior.id];
          }
          next[clientOperationId] = {
            form,
            recovery: 'local',
            id: clientOperationId,
            threadId: target,
            kind: kind === 'steer' ? 'steer' : 'start',
            ...(message.expectedTurnId ? { turnId: message.expectedTurnId } : {}),
            item: submittedUserMessage(clientOperationId, message, draft.attachments),
            status: 'submitting',
            createdAt: Date.now(),
          };
          return next;
        });
      }
      const source =
        selectedThreadRef.current?.id === target
          ? toThreadSummary(selectedThreadRef.current)
          : Object.values(projectStore.current.snapshot)
              .flatMap((page) => page.data)
              .find((row) => row.id === target);
      const parent =
        kind === 'reconcile'
          ? operationsRef.current.find((entry) => entry.clientOperationId === target)
          : undefined;
      const actionOwner =
        kind === 'resolve' &&
        selectedThreadRef.current?.actions.some((action) => action.actionId === target)
          ? selectedThreadRef.current
          : undefined;
      const parentThreadId = parent && operationThreadId(parent);
      const parentOwner = parentThreadId
        ? selectedThreadRef.current?.id === parentThreadId
          ? selectedThreadRef.current
          : Object.values(projectStore.current.snapshot)
              .flatMap((page) => page.data)
              .find((row) => row.id === parentThreadId)
        : undefined;
      const owner = actionOwner ?? source ?? parentOwner;
      const context =
        options?.actionContext ??
        (owner
          ? { threadId: owner.id, projectId: owner.projectId, title: owner.title }
          : parent?.context);
      const errorOwner = context?.threadId ?? (parent && operationThreadId(parent));
      const mutation: ThreadMutation | undefined =
        kind === 'archive' &&
        source &&
        typeof (body as { archived?: boolean }).archived === 'boolean'
          ? { projectId: source.projectId, archived: (body as { archived: boolean }).archived }
          : kind === 'rename' && source && typeof (body as { name?: string }).name === 'string'
            ? { projectId: source.projectId, title: (body as { name: string }).name.trim() }
            : undefined;
      if (mutation) {
        projectStore.current.beginMutation(clientOperationId, target, mutation, source);
        setProjectThreads(projectStore.current.snapshot);
        if (selectedRef.current === target && mutation.archived !== undefined) {
          const archived = projectStore.current.archived;
          const left = mutation.archived;
          if (left) clearSelection();
          else changeArchiveView(false);
          mutationNavigation.current.set(clientOperationId, {
            projectId: scopeKey(mutation.projectId),
            threadId: target,
            revision: navigationRevision.current,
            archived,
            left,
          });
          setThread((previous) => (previous ? { ...previous } : previous));
        }
      }
      track((previous) => [
        ...previous.filter((e) => e.clientOperationId !== clientOperationId),
        {
          clientOperationId,
          ...(pending ? { browserMessage: true } : {}),
          ...(draft?.kind === 'send' && parseQuestionReplies(draft.text)
            ? { questionReply: true }
            : {}),
          kind,
          target,
          createdAt: Date.now(),
          status: 'accepted',
          ...(context ? { context } : {}),
          ...(mutation ? { mutation } : {}),
          ...(skip ? { questionSkipIds: skip.questionIds } : {}),
          ...(kind === 'fork' || kind === 'create'
            ? {
                projectId:
                  kind === 'create'
                    ? target
                    : (options?.forkProjectId ??
                      projectStore.current.findProject(target) ??
                      projectRef.current),
                navigateToResult: true,
                ...(kind === 'fork'
                  ? {
                      navigationSource: {
                        projectId: projectRef.current,
                        threadId: selectedRef.current ?? null,
                      },
                    }
                  : {}),
              }
            : {}),
        },
      ]);
      try {
        const input = { ...body, clientOperationId };
        const { operation, live } = pending
          ? await messagePosts.submit(pending, (signal) => api.submit(path, input, signal))
          : { operation: await api.submit(path, input), live: false };
        if (live) return operation;
        if (
          options?.answerForm &&
          (operation.clientOperationId !== clientOperationId ||
            operation.target !== target ||
            operation.kind !== (kind === 'steer' ? 'turn.steer' : 'turn.start'))
        )
          throw new Error('Invalid answer receipt');
        if (pending && !matchesReceipt(pending, operation))
          throw new Error('Invalid message receipt');
        applyOperation(operation);
        if (kind === 'liveSettings' && operation.error?.code === 'TURN_CONFLICT')
          await refreshThread(target);
        return operation;
      } catch (problem) {
        // A stale turn can be rejected before dispatch, with no pending row
        // or live update. Refresh only its owner. Never forward the rejected
        // message or a queued settings change to the replacement turn.
        const turnConflict =
          problem instanceof HttpError && problem.problem.code === 'TURN_CONFLICT';
        if ((kind === 'steer' || kind === 'liveSettings') && turnConflict) {
          const refresh = refreshThread(target);
          if (kind === 'liveSettings') await refresh;
        }
        const known = operationsRef.current.find(
          (entry) => entry.clientOperationId === clientOperationId,
        );
        if (options?.answerForm && (!known || known.operation?.status === 'acknowledged'))
          return known?.operation;
        if (pending && (!known || known.operation || outbox !== box.current))
          return known?.operation;
        const definiteFailure =
          (!pending || !!outbox.operation(clientOperationId)) &&
          problem instanceof HttpError &&
          problem.status >= 400 &&
          problem.status < 500 &&
          problem.status !== 408 &&
          (!(pending || options?.answerForm) ||
            (!problem.authenticationRequired &&
              (!problem.problem.clientOperationId ||
                problem.problem.clientOperationId === clientOperationId))) &&
          (!options?.answerForm ||
            (known?.operation?.status !== 'dispatching' &&
              known?.operation?.status !== 'unknown')) &&
          (!(pending || options?.answerForm) ||
            !['AUTH_REQUIRED', 'OPERATION_CONFLICT', 'HTTP_ERROR'].includes(
              problem.problem.code,
            )) &&
          problem.problem.code !== 'RESULT_UNKNOWN';
        if (kind === 'saveModelDefaults') {
          // The picker reports write failures and missing receipts with the affected selection.
          if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        } else if (skip) {
          updateQuestionSkip(target, skip, definiteFailure ? 'failed' : 'unknown');
          if (definiteFailure) void refreshThread(target);
          if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        } else if (
          (!errorOwner || (definiteFailure && kind !== 'reconcile')) &&
          !((pending || options?.answerForm) && turnConflict) &&
          !(problem instanceof HttpError && problem.problem.code === 'THREAD_IN_USE')
        )
          report(problem, errorOwner, kind === 'reconcile' ? target : clientOperationId);
        if (kind === 'reconcile')
          track((previous) =>
            previous.map((entry) =>
              entry.clientOperationId === target
                ? { ...entry, recoveryError: readableError(problem) }
                : entry,
            ),
          );
        if (definiteFailure) {
          if (pending)
            outbox.put(
              {
                ...pending,
                phase: 'rejected',
                // Pre-acceptance creation errors leave uploads bound to the reserved ID.
                retryId:
                  !pending.threadId && pending.attachments?.length
                    ? pending.creationId!
                    : pending.retryId,
              },
              pending,
            );
          conversationDrafts.current.discard(clientOperationId);
          settleSubmission(clientOperationId, 'failed');
          if (mutation) settleMutation(clientOperationId);
          track((previous) =>
            previous.filter((entry) => entry.clientOperationId !== clientOperationId),
          );
          if (options?.throwOnError) throw problem;
          return undefined;
        }
        if (pending) {
          // Release the composer before a potentially stalled lookup. A later creation
          // receipt stages the message only and cannot take ownership of a new draft.
          conversationDrafts.current.discard(clientOperationId);
          track((previous) =>
            previous.map((entry) =>
              entry.clientOperationId === clientOperationId
                ? { ...entry, status: 'unknown', navigateToResult: false }
                : entry,
            ),
          );
          if (kind === 'steer') void checkSteer(clientOperationId);
          else
            void api
              .operation(clientOperationId, AbortSignal.timeout(5000))
              .then((receipt) => {
                if (matchesReceipt(pending, receipt)) applyOperation(receipt);
              })
              .catch((error) => {
                if (known) recordLookupError(known, error);
              });
          return;
        }
        // A live receipt may have beaten the failed HTTP response.
        if (kind === 'steer' || options?.answerForm) {
          const current = operationsRef.current.find(
            (entry) => entry.clientOperationId === clientOperationId,
          );
          if (!current || current.operation) return current?.operation;
        }
        track((previous) =>
          previous.map((entry) =>
            entry.clientOperationId === clientOperationId
              ? { ...entry, status: 'unknown', error: readableError(problem) }
              : entry,
          ),
        );
        settleSubmission(clientOperationId, 'unknown');
        // Query the same operation identity. Never automatically resend an uncertain intent.
        if (kind === 'steer') return await checkSteer(clientOperationId);
        const entry = operationsRef.current.find(
          (current) => current.clientOperationId === clientOperationId,
        );
        try {
          const recovered = await api.operation(clientOperationId);
          applyOperation(recovered);
          if (
            (options?.forkProjectId || kind === 'saveModelDefaults') &&
            recovered.status === 'failed'
          )
            return recovered;
          if (recovered.status === 'acknowledged') {
            setError((previous) => (previous === readableError(problem) ? undefined : previous));
            return recovered;
          }
        } catch (lookupProblem) {
          if (lookupProblem instanceof HttpError && lookupProblem.authenticationRequired)
            report(lookupProblem);
          else if (entry) {
            recordLookupError(entry, lookupProblem);
          }
        }
        if (options?.throwOnError)
          throw new HttpError(409, {
            code: 'RESULT_UNKNOWN',
            message: 'Operation result unconfirmed',
          });
        return undefined;
      } finally {
        if (pending) posting.delete(pending.id);
        if (skip) activeSkipPosts.current.delete(clientOperationId);
        busyRef.current.delete(key);
        setBusy([...busyRef.current]);
      }
    },
    [
      messagePosts,
      applyOperation,
      report,
      track,
      system,
      checkSteer,
      recordLookupError,
      clearSelection,
      changeArchiveView,
      settleMutation,
      settleSubmission,
      updateQuestionSkip,
      refreshThread,
    ],
  );

  const cancelResultNavigation = () => {
    clearNotificationTarget();
    navigationRevision.current++;
    if (operationsRef.current.some((entry) => entry.navigateToResult))
      track((previous) =>
        previous.map((entry) =>
          entry.navigateToResult ? { ...entry, navigateToResult: false } : entry,
        ),
      );
  };

  const retryConnection = () => {
    const stream = streamRef.current;
    if (authRequired || !stream || retryFeedback.current !== undefined) return;
    // Give even an immediate offline failure visible feedback, and collapse repeated taps.
    setRetrying(true);
    retryFeedback.current = setTimeout(() => {
      retryFeedback.current = undefined;
      setRetrying(false);
    }, 400);
    stream.reconnect();
    if (!navigator.onLine) return;
    if (!projectsLoadedRef.current || projectsError) void refreshProjects(true);
    if (systemError && connection === 'connected') void refreshSystem();
    if (selectedRef.current && (!selectedThreadRef.current || threadReadFailure))
      void refreshThread();
  };
  const localMessages = useMemo(
    () =>
      box.current
        .all()
        .filter((e) => e.project === projectId)
        .map((e) => bubble(e, posting.has(e.id))),
    [outboxRevision, projectId, busy],
  );
  const historyVisit = useCallback((id: string) => streamRef.current?.cache.get(id)?.visit, []);
  const visibleThread = useMemo(() => {
    if (!thread) return;
    const replacements = new Set<string>();
    for (const local of localMessages) {
      if (local.threadId !== thread.id) continue;
      const body = box.current.get(local.id)?.body;
      const original = body?.replaceFailedId ?? body?.replaceInterrupted?.id;
      if (original) replacements.add(original);
    }
    return withPendingMessages(
      projectStore.current.project(thread),
      [...Object.values(localSubmissions), ...localMessages],
      replacements,
    );
  }, [thread, projectThreads, operations, localSubmissions, localMessages]);
  const visibleError = !errorThreadId || errorThreadId === selectedId ? error : undefined;
  return {
    approvals,
    storageWarning: storageWarning || answerStorageWarning,
    answerForm: (id: string) => localSubmissions[id]?.form,
    outbox: box.current,
    firstPending: !selectedId ? localMessages.filter((m) => box.current.get(m.id)?.creationId) : [],
    forgetLocalFailure: (id: string) => {
      const local = box.current.get(id);
      if (local && local.phase !== 'gateway' && !posting.has(id)) box.current.remove(id);
      if (
        errorOperation.current === id ||
        (local?.creationId && errorOperation.current === local.creationId)
      ) {
        setError(undefined);
        setErrorDetails(undefined);
      }
      setLocalSubmissions((previous) => {
        if (previous[id]?.status !== 'failed') return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
    },
    deleteFailedMessage: async (failure: PendingUserMessage) => {
      if (
        failure.recovery === 'local' &&
        box.current.get(failure.id)?.project === projectRef.current
      )
        return true;
      if (
        (failure.status !== 'failed' && !failure.interrupted) ||
        failure.threadId !== selectedRef.current
      )
        return false;
      if (failure.recovery === 'local') return true;
      try {
        await request(
          '/api/threads/' +
            encodeURIComponent(failure.threadId) +
            (failure.interrupted ? '/interrupted-messages/' : '/failed-messages/') +
            encodeURIComponent(failure.id) +
            '/delete',
          failure.interrupted ? { turnId: failure.turnId } : {},
        );
        return true;
      } catch (error) {
        report(error, failure.threadId);
        return false;
      } finally {
        void refreshThread(failure.threadId);
      }
    },
    resolveAction: (
      actionId: string,
      resolution: ActionResolution,
      actionContext?: SavedOperation['context'],
    ) =>
      run(
        'resolve',
        actionId,
        `/api/actions/${encodeURIComponent(actionId)}/resolve`,
        { resolution },
        undefined,
        { actionContext, throwOnError: Boolean(actionContext) },
      ),
    notificationTarget,
    clearNotificationTarget,
    notificationFailed,
    projects,
    unassignedIndex,
    projectsLoaded,
    projectsError,
    browserOffline,
    reconnecting,
    retrying,
    reorderProjects: async (input: ReorderProjectsInput) => {
      const revision = ++projectRevision.current;
      try {
        const snapshot = await api.reorderProjects(input);
        // A newer event (possibly from another tab) takes precedence over this response.
        if (revision === projectRevision.current) {
          projectRevision.current++;
          applyProjects(snapshot);
        }
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        await refreshProjects();
        throw problem;
      }
    },
    openImportedProject: async (id: string, onRegistered?: (id: string) => void) => {
      projectRevision.current++;
      await refreshProjects();
      if (onRegistered) return onRegistered(id);
      if (projectsRef.current.some((entry) => entry.id === id)) {
        cancelResultNavigation();
        selectProject(id);
      }
    },
    addProject: async (
      input: { path: string; name?: string },
      onRegistered?: (id: string) => void,
    ) => {
      projectRevision.current++;
      try {
        const added = await api.addProject(input);
        await refreshProjects();
        if (onRegistered) return onRegistered(added.id);
        if (projectsRef.current.some((entry) => entry.id === added.id)) {
          cancelResultNavigation();
          selectProject(added.id);
        }
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        throw problem;
      }
    },
    renameProject: async (id: string, name: string) => {
      projectRevision.current++;
      try {
        await api.renameProject(id, name);
        await refreshProjects();
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        throw problem;
      }
    },
    removeProject: async (id: string) => {
      projectRevision.current++;
      try {
        await api.removeProject(id);
        await refreshProjects();
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        throw problem;
      }
    },
    projectId,
    draftKey: conversationDrafts.current.key(projectId, selectedId),
    draftCreationId: conversationDrafts.current.creationId(
      conversationDrafts.current.key(projectId, selectedId),
    ),
    restoringSelection,
    firstMessages,
    postMessage: messageSender({
      run,
      box,
      projectRef,
      selectedRef,
      selectedThreadRef,
      conversationDrafts,
      firstMessagesRef,
      setFirstMessages,
      report,
    }),
    openDraft: () => {
      cancelResultNavigation();
      selectProject(projectRef.current);
      return conversationDrafts.current.key(projectRef.current);
    },
    setProjectId: (id: string) => {
      cancelResultNavigation();
      selectProject(id);
    },
    archiveView,
    setArchiveView: (archived: boolean) => {
      if (archived === projectStore.current.archived) return;
      cancelResultNavigation();
      clearSelection();
      changeArchiveView(archived);
    },
    archiveThread: async (id: string, archived: boolean) => {
      const revision = navigationRevision.current;
      const operation = await run('archive', id, `/api/threads/${encodeURIComponent(id)}/archive`, {
        archived,
      });
      // Overview events update just this row, preserving loaded pages and scroll.
      // Only reconcile the original detail if the user has not navigated elsewhere.
      if (
        operation?.status === 'acknowledged' &&
        selectedRef.current === id &&
        navigationRevision.current === revision
      )
        await refreshThread();
    },
    projectThreads,
    entryMarkId,
    changeReadState,
    setThreadPinned: async (threadId: string, pinned: boolean) => {
      const accept = projectStore.current.guardSummaryResponse(threadId);
      try {
        const { summary, cursor } = await api.setThreadPinned(threadId, pinned);
        if (accept(cursor)) updateSummary(summary, cursor);
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        throw problem;
      }
    },
    setThreadUnread: (thread: ThreadSummary, unread: boolean) =>
      changeReadState(
        thread.id,
        unread
          ? 'unread'
          : {
              turnId: completedTurnId(thread) ?? null,
              unreadMarkId: thread.unreadMarkId,
            },
      ),
    setThreadNotifications: async (threadId: string, enabled: boolean) => {
      try {
        await api.setThreadNotifications(threadId, enabled);
      } catch (problem) {
        if (problem instanceof HttpError && problem.authenticationRequired) report(problem);
        throw problem;
      }
    },
    cacheScope,
    preferenceScope,
    threads: projectThreads[projectId]?.data ?? [],
    nextCursor: projectThreads[projectId]?.nextCursor ?? null,
    thread: visibleThread,
    historyVisit,
    selectedId,
    threadReadFailure,
    selectThread: (id: string, owningProjectId?: string) => {
      cancelResultNavigation();
      return selectThread(id, owningProjectId);
    },
    system,
    connection,
    error: visibleError ?? (projectsLoaded ? (projectsError ?? systemError) : undefined),
    errorDetails: visibleError ? errorDetails : undefined,
    clearError: () => {
      setError(undefined);
      setErrorDetails(undefined);
      if (projectsLoaded) setProjectsError(undefined);
      setSystemError(undefined);
    },
    authRequired: authRequired || connection === 'authenticationRequired',
    busy,
    loadingThreads: projectThreads[projectId]?.loading ?? false,
    operations,
    settings: settingsByScope[selectedId ? `thread:${selectedId}` : `project:${projectId}`] ?? {},
    setSettings,
    getProjectSettings,
    updateLiveSettings: (settings: import('../../shared/types').LiveSettings) => {
      const target = selectedThreadRef.current;
      const turn = target?.turns.at(-1);
      if (!target?.managed || !turn) return;
      const previous = liveSettingsQueue.current.get(target.id) ?? Promise.resolve();
      const writing = previous
        .catch(() => {})
        .then(() => {
          const current = selectedThreadRef.current;
          const latest = current?.turns.at(-1);
          if (
            !current?.managed ||
            current.id !== target.id ||
            latest?.id !== turn.id ||
            !isActive(latest.status)
          )
            return;
          return run(
            'liveSettings',
            target.id,
            `/api/threads/${encodeURIComponent(target.id)}/live-settings`,
            { expectedTurnId: turn.id, settings },
          );
        });
      liveSettingsQueue.current.set(target.id, writing);
      void writing.finally(() => {
        if (liveSettingsQueue.current.get(target.id) === writing)
          liveSettingsQueue.current.delete(target.id);
      });
    },
    savingModelDefaults: busy.some((entry) => entry.startsWith('saveModelDefaults:')),
    saveModelDefaults: (async (settings) => {
      const project = projectRef.current;
      try {
        const operation = await run(
          'saveModelDefaults',
          `model-defaults:${project}`,
          `${scopeApi(project)}/model-defaults`,
          { settings },
          undefined,
          { throwOnError: true },
        );
        if (operation?.status === 'failed') return 'failed';
        if (operation?.status !== 'acknowledged') return 'unknown';
        return (operation.result as ModelDefaultsResult | undefined)?.status ?? 'unknown';
      } catch (problem) {
        return problem instanceof HttpError && problem.problem.code !== 'RESULT_UNKNOWN'
          ? 'failed'
          : 'unknown';
      }
    }) satisfies SaveModelDefaults,
    run,
    questionSkips,
    skipQuestions: (threadId: string, questionIds: string[]) =>
      enqueueQuestionSkip(threadId, questionIds, async (skip) => {
        await run(
          'dismissQuestions',
          threadId,
          `/api/threads/${encodeURIComponent(threadId)}/questions/dismiss`,
          { questionIds: skip.questionIds },
          undefined,
          { questionSkip: skip },
        );
      }),
    loadThreads,
    loadProjectThreads,
    refreshProjects,
    refreshThread,
    refreshAfterResume,
    refreshSystem,
    refreshOperations,
    checkSteer,
    discardMissingOperation: (id: string) => {
      const entry = operationsRef.current.find((current) => current.clientOperationId === id);
      if (
        !entry ||
        !canDiscardMissingOperation(entry) ||
        busyRef.current.has(`lookup:${id}`) ||
        (entry.kind === 'steer' && entry.target !== selectedRef.current) ||
        (entry.questionSkipIds
          ? activeSkipPosts.current.has(id)
          : busyRef.current.has(`${entry.kind}:${entry.target}`))
      )
        return;
      const local = box.current.operation(id);
      if (local) box.current.remove(local.id);
      conversationDrafts.current.discard(id);
      if (entry.kind === 'steer' || entry.questionReply) {
        setLocalSubmissions((previous) => {
          if (previous[id]?.status !== 'unknown') return previous;
          const next = { ...previous };
          delete next[id];
          return next;
        });
      }
      if (entry.mutation) settleMutation(id, undefined, false);
      if (entry.questionSkipIds)
        updateQuestionSkip(
          entry.target,
          { clientOperationId: id, questionIds: entry.questionSkipIds },
          'failed',
        );
      track((previous) => previous.filter((current) => current.clientOperationId !== id));
      setError((previous) => (previous === entry.lookupError?.message ? undefined : previous));
    },
    retryConnection,
    notifications,
  };
}
