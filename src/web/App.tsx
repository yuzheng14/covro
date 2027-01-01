import { findQuestionCard, focusConversationItem } from './lib/conversation-focus';
import { scopeKey, UNASSIGNED_SCOPE } from '../shared/workspace-scope';
import { displayMessage, messageDetails } from './i18n/messages';
import { t, useInterfaceLocale } from './i18n';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { InstructionEditor } from './instructions/InstructionEditor';
import { ArrowLeft, ChevronRight, FileText, ListChecks, Menu, Pencil, WifiOff } from 'lucide-react';
import type { Settings, ThreadSummary, ReviewTarget, PendingUserMessage } from '../shared/types';
import { useCommandPrompt } from './hooks/useCommandPrompt';
import { ReviewTargetDialog } from './components/ReviewTargetDialog';
import { SessionLoopDialog } from './components/SessionLoopDialog';
import { ThreadGoalDialog, GoalBanner } from './components/ThreadGoalDialog';
import { CommandDialog } from './components/CommandDialog';
import { GuardianDenialsDialog } from './components/GuardianDenialsDialog';
import { WorkspaceDiffDialog } from './components/WorkspaceDiffDialog';
import { useBriefQuestion } from './teams/useBriefQuestion';
import { TeamSourceJump } from './teams/TeamSourceJump';
import { useLeaderApprovals } from './teams/LeaderApprovals';
import { LeaderInbox, LeaderEntry } from './teams/LeaderInbox';
import { TeamSetupDialog } from './teams/TeamSetupDialog';
import { TeamsEntry } from './teams/TeamsEntry';
import { TeamsDialog } from './teams/TeamsDialog';
import { useTeams } from './teams/useTeams';
import type { AsyncQuestionReply } from '../shared/types';
import type { AnswerForm } from './hooks/useLocalSubmissions';
import { useAnswerRecovery } from './hooks/useAnswerRecovery';
import { useWorkspace } from './hooks/useWorkspace';
import { useThreadReadState } from './hooks/useThreadReadState';
import { useNewSessionShortcut } from './hooks/useNewSessionShortcut';
import { Sidebar } from './components/Sidebar';
import { SidebarAccountUsage } from './components/SidebarAccountUsage';
import { UpdateShortcut } from './components/UpdateShortcut';
import { WorkspaceNavigation, useNavigationDrawer } from './components/WorkspaceNavigation';
import { ImagePreviewEpoch } from './components/ImagePreview';
import { FilePreviewProvider } from './components/FilePreviewProvider';
import { ContextCompaction } from './components/ContextCompaction';
import { Conversation } from './components/Conversation';
import { PendingQuestionsDialog } from './components/PendingQuestionsDialog';
import type { PendingQuestion, QuestionLocation } from '../shared/pending-questions';
import { api } from './lib/api';
import { notificationURL } from './lib/notification-navigation';
import { WorkspaceStart } from './components/WorkspaceStart';
import { ThreadId } from './components/ThreadId';
import { ThreadTitle } from './components/ThreadTitle';
import { SessionNotifications } from './components/SessionNotifications';
import { HeaderActions } from './components/HeaderActions';
import { Composer } from './components/Composer';
import { ActionCard } from './components/ActionCard';
import { ApprovalsButton, ApprovalsDialog } from './components/ApprovalsDialog';
import { Diagnostics, DiagnosticsEntry } from './components/Diagnostics';
import { isActive, Status } from './components/Status';
import { Icon } from './components/Icon';
import { Button } from './components/ui/button';
import { ControlHint } from './components/ControlHint';
import {
  blocksTarget,
  blocksMessage,
  continuationTarget,
  isUnconfirmedSteer,
  type SavedOperation,
} from './lib/operations';
import { operationName, operationReason } from './components/OperationCard';
import { createSlashCommands, type SlashCommandContext } from './lib/slash-commands';
import { downloadThreadExport } from './lib/thread-export';
import { parseQuestionReplies, encodeQuestionReplies } from '../shared/async-questions';
import { pendingAttention } from '../shared/thread-attention';
import { CompatibilityNotice } from './components/CompatibilityNotice';
import { AgentNotificationJump } from './components/AgentNotificationJump';
import { AgentNotifications } from './components/AgentNotifications';
import { BackgroundTasks } from './components/BackgroundTasks';
import { useBackgroundTasks } from './hooks/useBackgroundTasks';
import { ContinueInProjectDialog } from './components/ContinueInProjectDialog';
import { ProjectDialog } from './components/ProjectDialog';
import {
  SettingsDialog,
  SettingsTrigger,
  type SettingsCategory,
  type SettingsPage,
} from './components/SettingsDialog';
import { useConversationHistory } from './hooks/useConversationHistory';
import { useUpdates } from './hooks/useUpdates';
import { useShell } from './hooks/useShell';
import { shellContext } from './lib/shell-context';
import { usePendingApprovalFocus } from './hooks/usePendingApprovalFocus';
import { useCompactHeader } from './hooks/useCompactHeader';
import { useMobileInputViewport } from './hooks/useMobileInputViewport';
import { usesMobileInput } from './lib/mobile-input';
import { ShellPanel } from './components/ShellPanel';
import { DevPreview } from './components/DevPreview';
import { shellActive } from '../shared/shell';
import { updateActive } from '../shared/updates';
import {
  canConfirmCompatibility,
  compatibilityConfirmationRequired,
  compatibilityConfirmationInput,
  compatibilityFingerprint,
} from './lib/compatibility';

const encode = encodeURIComponent;

function WorkspaceLayout({
  threadId,
  cwd,
  previewEpoch,
  getHistoryCursor,
  children,
}: {
  threadId?: string;
  cwd?: string;
  previewEpoch?: string;
  getHistoryCursor: (targetId: string) => string | undefined;
  children: ReactNode;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  useMobileInputViewport(shellRef, usesMobileInput(navigator));
  return (
    <div className="app-shell" ref={shellRef}>
      <ImagePreviewEpoch value={previewEpoch}>
        <FilePreviewProvider
          previewEpoch={previewEpoch}
          threadId={threadId}
          cwd={cwd}
          getHistoryCursor={getHistoryCursor}
        >
          {children}
        </FilePreviewProvider>
      </ImagePreviewEpoch>
    </div>
  );
}

export function App() {
  useInterfaceLocale();
  const workspace = useWorkspace();
  const teams = useTeams(
    workspace.connection === 'connected' && !workspace.authRequired,
    workspace.selectedId ?? undefined,
  );
  const diagnosticThreads = useMemo(
    () => Object.values(workspace.projectThreads).flatMap((page) => page.data),
    [workspace.projectThreads],
  );
  const [focusedOperationId, setFocusedOperationId] = useState<string>();
  const [shellOpen, setShellOpen] = useState(false);
  const [shellCollapsed, setShellCollapsed] = useState(false);
  const updates = useUpdates();
  const backgroundTasks = useBackgroundTasks(!workspace.authRequired);
  const selectedMarkId = workspace.threads.find(
    (row) => row.id === workspace.selectedId,
  )?.unreadMarkId;
  const { isUnread, markCompletedRead } = useThreadReadState(
    workspace.projectThreads,
    workspace.connection === 'connected' && !workspace.authRequired,
    workspace.changeReadState,
    selectedMarkId,
  );
  const {
    open: sidebarOpen,
    overlay: sidebarOverlay,
    setOpen: setSidebarOpen,
  } = useNavigationDrawer();
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const compactHeader = useCompactHeader(header);
  const pendingApprovalFocus = usePendingApprovalFocus(workspace.selectedId, header);
  const moreActions = useRef<HTMLButtonElement>(null);
  const diagnosticsTrigger = useRef<HTMLButtonElement>(null);
  const diagnosticsReturn = useRef<HTMLElement | null>(null);
  const shellTrigger = useRef<HTMLButtonElement>(null);
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const [skillsRequest, setSkillsRequest] = useState(0);
  const [threadPanel, setThreadPanel] = useState<{
    threadId: string;
    kind: 'instructions' | 'setup';
  }>();
  useEffect(() => setThreadPanel(undefined), [workspace.selectedId]);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>();
  const settingsOpen = Boolean(settingsPage);
  const notificationSettingsOpen = settingsPage?.category === 'general';
  const openSettings = (category?: SettingsCategory) => setSettingsPage({ category });
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const statusCheck = useRef(false);
  const [continuation, setContinuation] = useState<ThreadSummary>();
  // A live receipt can open the copy before the HTTP response arrives.
  useEffect(() => setContinuation(undefined), [workspace.selectedId, workspace.projectId]);
  const [projectDialog, setProjectDialog] = useState<
    | { kind: 'add'; cloneId?: string; onRegistered?: (id: string) => void }
    | { kind: 'manage'; id: string }
  >();
  const [checkingCompatibility, setCheckingCompatibility] = useState(false);
  const [compatibilityDialogOpen, setCompatibilityDialogOpen] = useState(false);
  const compatibilityAttempt = useRef(false);
  const project = workspace.projects.find((entry) => entry.id === workspace.projectId);
  const shellWorkspace = shellContext(workspace, project);
  const shell = useShell(shellOpen, shellWorkspace.target);
  const managedProject =
    projectDialog?.kind === 'manage'
      ? workspace.projects.find((entry) => entry.id === projectDialog.id)
      : undefined;
  useEffect(() => {
    if (projectDialog?.kind === 'manage' && !managedProject) setProjectDialog(undefined);
  }, [projectDialog, managedProject]);
  const openAddProject = () => {
    setSidebarOpen(false);
    setProjectDialog({ kind: 'add' });
  };
  const { thread, system, approvals } = workspace;
  const approvalsOpen = approvals.view !== 'counts' && !workspace.authRequired;
  const approvalSource = useRef<{ threadId: string; actionId: string } | null>(null);
  useLayoutEffect(() => {
    const source = approvalSource.current;
    if (!source) return;
    const active = document.activeElement;
    // Stop following a slow read if the user has moved on.
    if (
      approvalsOpen ||
      workspace.authRequired ||
      workspace.selectedId !== source.threadId ||
      (active !== document.body && active !== header.current)
    ) {
      approvalSource.current = null;
      return;
    }
    // Keep a keyboard destination while loading or if the request has retired.
    // Only the original card can take focus, never a decision or the next row.
    if (thread?.id === source.threadId) {
      approvalSource.current = null;
      const card = document.querySelector<HTMLElement>(
        `.pending-actions [data-attention-id="${CSS.escape(source.actionId)}"]`,
      );
      if (card && focusConversationItem(card, 'start')) return;
    }
    if (workspace.threadReadFailure) approvalSource.current = null;
    header.current?.focus({ preventScroll: true });
  }, [
    approvalsOpen,
    workspace.selectedId,
    workspace.threadReadFailure,
    workspace.authRequired,
    thread,
  ]);
  const approvalButton = (
    <ApprovalsButton
      open={approvalsOpen}
      total={approvals.badgeTotal}
      disabled={workspace.authRequired}
      onOpen={() => approvals.setView('current')}
    />
  );
  const [questionDialog, setQuestionDialog] = useState<string>();
  const questionReturn = useRef<HTMLButtonElement | null>(null);
  const [locatedQuestion, setLocatedQuestion] = useState<{
    threadId: string;
    location: QuestionLocation;
  }>();
  const questionFocus = useRef<PendingQuestion | undefined>(undefined);
  const questions = thread?.pendingQuestions;
  const questionSkips = thread ? workspace.questionSkips.get(thread.id) : undefined;
  const skipStatuses = [...(questionSkips ?? [])]
    .filter(([id]) => thread?.questionTracking?.[id]?.status !== 'dismissed')
    .map(([, entry]) => entry.status);
  const skippingQuestions = skipStatuses.includes('skipping');
  const unconfirmedQuestionSkips = skipStatuses.includes('unknown');
  const questionsOpen = Boolean(
    thread &&
    thread.id === workspace.selectedId &&
    questionDialog === thread.id &&
    !workspace.authRequired,
  );
  const openQuestions = (from: HTMLButtonElement | null) => {
    questionReturn.current = from;
    workspace.clearNotificationTarget();
    setQuestionDialog(thread?.id);
  };
  const closeQuestions = () => setQuestionDialog(undefined);
  useLayoutEffect(() => {
    if (questionDialog && (questionDialog !== workspace.selectedId || workspace.authRequired)) {
      questionReturn.current = null;
      questionFocus.current = undefined;
      setQuestionDialog(undefined);
    }
    if (
      locatedQuestion &&
      (locatedQuestion.threadId !== workspace.selectedId || workspace.authRequired)
    )
      setLocatedQuestion(undefined);
  }, [questionDialog, locatedQuestion, workspace.selectedId, workspace.authRequired]);
  const location = locatedQuestion?.threadId === thread?.id ? locatedQuestion?.location : undefined;
  const focusQuestion = (question: PendingQuestion) => {
    const card = findQuestionCard(question.target, question.turnId);
    const field = [...(card?.querySelectorAll<HTMLElement>('[data-question-id]') ?? [])].find(
      (entry) => entry.dataset.questionId === question.id,
    );
    const focus = field?.querySelector<HTMLElement>('[tabindex="-1"]');
    return !!focus && focusConversationItem(focus);
  };
  useLayoutEffect(() => {
    if (questionsOpen || !questionReturn.current) return;
    const from = questionReturn.current;
    const target = questionFocus.current;
    questionReturn.current = null;
    questionFocus.current = undefined;
    if (target && focusQuestion(target)) return;
    (from.isConnected && from.getClientRects().length
      ? from
      : ([...(header.current?.querySelectorAll<HTMLElement>('.status-trigger') ?? [])].find(
          (trigger) => trigger.getClientRects().length,
        ) ?? header.current)
    )?.focus({ preventScroll: true });
  }, [questionsOpen]);
  const needsDiagnostics =
    workspace.operations.length > 0 ||
    workspace.connection === 'disconnected' ||
    workspace.connection === 'authenticationRequired' ||
    (system && (!system.ready || system.authenticated === false)) ||
    thread?.status === 'unknown';
  const historyForbidden =
    workspace.authRequired ||
    Boolean(
      workspace.threadReadFailure &&
      workspace.threadReadFailure.id === workspace.selectedId &&
      [401, 403, 404].includes(workspace.threadReadFailure.status),
    );
  const { teamSource, setTeamSource, openQuestion, backToBrief } = useBriefQuestion(
    teams,
    workspace,
  );
  const teamsWasOpen = useRef(false);
  useLayoutEffect(() => {
    const returning = teamsWasOpen.current && !teams.open;
    teamsWasOpen.current = Boolean(teams.open);
    if (!returning || document.activeElement !== document.body) return;
    // Native dialog restoration loses its target when the phone notice replaces
    // the header entry, disappears or Teams is disabled during the visit.
    const entries = header.current?.parentElement?.querySelectorAll<HTMLElement>('.teams-entry');
    const entry = Array.from(entries ?? []).find((button) => button.getClientRects().length);
    (entry ?? header.current)?.focus({ preventScroll: true });
  }, [teams.open]);
  useEffect(() => {
    if (
      teams.open ||
      !teams.status?.enabled ||
      historyForbidden ||
      teamSource?.threadId !== workspace.selectedId ||
      workspace.threadReadFailure?.id === teamSource?.threadId
    )
      setTeamSource(undefined);
  }, [
    teams.open,
    teams.status?.enabled,
    historyForbidden,
    teamSource,
    workspace.selectedId,
    workspace.threadReadFailure,
  ]);
  const history = useConversationHistory(thread, workspace.selectedId, {
    historyVisit: workspace.historyVisit,
    projectId: workspace.projectId,
    scope: workspace.cacheScope,
    forbidden: historyForbidden,
    locatingNotice:
      Boolean(teamSource) ||
      workspace.notificationTarget?.target.kind === 'agent' ||
      workspace.notifications.pendingDestination?.target?.kind === 'agent',
  });
  const loadedThread = history.thread;
  const attention = useMemo(() => {
    if (!loadedThread) return [];
    const turn = location?.turn;
    const view =
      turn && !loadedThread.turns.some(({ id }) => id === turn.id)
        ? { ...loadedThread, turns: [turn, ...loadedThread.turns] }
        : loadedThread;
    const hidden = new Set(
      [...(questionSkips ?? [])].flatMap(([id, { status }]) => (status === 'failed' ? [] : [id])),
    );
    return pendingAttention(view, location?.replies, hidden);
  }, [loadedThread, location, questionSkips]);
  const loadedQuestionCount = attention.filter(
    (request) => request.target.kind === 'question',
  ).length;
  const canOpenQuestions = Boolean(thread && questions && !thread.archived && !historyForbidden);
  const hasNativeQuestions = thread?.actions.some(
    (action) => action.kind === 'questions' && ['pending', 'responding'].includes(action.status),
  );
  const { notificationTarget, clearNotificationTarget } = workspace;
  useEffect(() => {
    if (!notificationTarget) return;
    // Leave navigation available while a failed jump shows its recovery actions.
    if (notificationTarget.state && notificationTarget.state !== 'checking') return;
    if (sidebarOpen || notificationSettingsOpen) {
      setSidebarOpen(false);
      if (notificationSettingsOpen) setSettingsPage(undefined);
      return;
    }
    const { target } = notificationTarget;
    if (target.kind === 'agent' || history.thread?.id !== notificationTarget.threadId || !thread)
      return;
    const card = [...document.querySelectorAll<HTMLElement>('[data-attention-id]')].find(
      (element) =>
        element.dataset.attentionKind === target.kind && element.dataset.attentionId === target.id,
    );
    if (card) {
      focusConversationItem(card, 'start');
    } else if (
      target.kind === 'question' &&
      history.thread.history?.olderCursor &&
      !historyForbidden
    ) {
      if (!history.loading && !history.error) void history.loadOlder();
      return;
    }
    // A resolved or expired request simply opens the current conversation.
    clearNotificationTarget();
  }, [
    notificationTarget,
    history.thread,
    history.loading,
    history.error,
    history.loadOlder,
    thread,
    historyForbidden,
    clearNotificationTarget,
    sidebarOpen,
    notificationSettingsOpen,
  ]);
  const resumeAttempt = useRef<string | undefined>(undefined);
  const canControl = Boolean(
    system?.ready &&
    system.authenticated !== false &&
    workspace.connection === 'connected' &&
    !workspace.authRequired,
  );
  const leaderApprovals = useLeaderApprovals(teams, approvals, {
    onQuestion: openQuestion,
    scope: workspace.projectId,
    selected: canControl && !historyForbidden ? workspace.selectedId : null,
    epoch: system?.codexEpoch,
    projects: workspace.projects,
  });
  const canOperate =
    canControl &&
    (workspace.projectId === UNASSIGNED_SCOPE || Boolean(project?.available)) &&
    !compatibilityConfirmationRequired(system);
  const canConfirm = canConfirmCompatibility(system, workspace.connection, workspace.authRequired);
  const compatibilityTarget = compatibilityFingerprint(system) ?? '';
  const busyFor = (kind: string, target = thread?.id ?? '') =>
    workspace.busy.includes(`${kind}:${target}`);
  const unsettledFor = (target: string) =>
    workspace.operations.some((entry) => blocksTarget(entry, target));
  const creating = (projectId: string) =>
    workspace.firstMessages.includes(projectId) ||
    busyFor('create', projectId) ||
    workspace.operations.some((entry) => blocksMessage(entry, projectId));
  const canCreate = (projectId: string) =>
    canControl &&
    !workspace.savingModelDefaults &&
    !compatibilityConfirmationRequired(system) &&
    (projectId === UNASSIGNED_SCOPE ||
      Boolean(workspace.projects.find((entry) => entry.id === projectId)?.available));
  const openNewSession = (projectId: string) => {
    if (!canCreate(projectId) || creating(projectId)) return;
    workspace.setProjectId(projectId);
    setSidebarOpen(false);
    setComposerFocusRequest((request) => request + 1);
  };
  useNewSessionShortcut(canCreate(workspace.projectId) && !creating(workspace.projectId), () =>
    openNewSession(workspace.projectId),
  );
  const activeTurn = thread?.turns.findLast((turn) => isActive(turn.status));
  const actions =
    thread?.actions.filter(
      (action) =>
        action.status === 'pending' ||
        action.status === 'responding' ||
        (action.kind === 'unsupported' && action.status === 'expired'),
    ) ?? [];
  const waitingForConfirmation = thread
    ? (unsettledFor(thread.id) && !busyFor('resume')) ||
      (thread.managed && thread.status === 'unknown') ||
      (thread.execution && !thread.execution.ended && thread.status === 'unknown')
    : !busyFor('create', workspace.projectId) && unsettledFor(workspace.projectId);
  const steering =
    activeTurn && thread?.execution?.turnId === activeTurn.id ? thread.execution : undefined;
  const waitingForMessage = Boolean(
    waitingForConfirmation &&
    ((thread?.status === 'unknown' &&
      (thread.managed || (thread.execution && !thread.execution.ended))) ||
      workspace.operations.some((entry) =>
        blocksMessage(entry, thread?.id ?? workspace.projectId, steering),
      )),
  );
  const blockingOperation = workspace.operations.find((entry) =>
    blocksMessage(entry, thread?.id ?? workspace.projectId, steering),
  );
  const checkingSubmission =
    blockingOperation && isUnconfirmedSteer(blockingOperation)
      ? busyFor('lookup', blockingOperation.clientOperationId)
      : checkingStatus;
  const resumeBlocked = Boolean(
    thread &&
    (!canOperate ||
      thread.archived ||
      workspace.operations.some((entry) => blocksMessage(entry, thread.id)) ||
      busyFor('resume') ||
      (thread.execution && !thread.execution.ended)),
  );
  const { run, refreshThread, refreshAfterResume } = workspace;
  const resumeThread = useCallback(
    (source: 'automatic' | 'manual') => {
      if (!thread || resumeBlocked) return;
      resumeAttempt.current = `${system?.codexEpoch}:${thread.id}`;
      // Preserve the saved session settings; composer overrides apply when sending a task.
      void run('resume', thread.id, `/api/threads/${encode(thread.id)}/resume`).then((operation) =>
        source === 'automatic'
          ? refreshAfterResume(thread.id, operation)
          : refreshThread(thread.id),
      );
    },
    [thread, resumeBlocked, system?.codexEpoch, run, refreshThread, refreshAfterResume],
  );
  useEffect(() => {
    if (!system?.ready || thread?.archived) resumeAttempt.current = undefined;
    if (!thread || thread.managed || resumeBlocked) return;
    const key = `${system?.codexEpoch}:${thread.id}`;
    if (resumeAttempt.current !== key) resumeThread('automatic');
  }, [thread, system?.ready, system?.codexEpoch, resumeBlocked, resumeThread]);
  const pendingForkFor = (id: string) =>
    workspace.operations.find((entry) => entry.kind === 'fork' && blocksTarget(entry, id));
  const pendingFork = thread && pendingForkFor(thread.id);
  const supportsFork = system?.capabilities.includes('thread/fork') ?? false;
  const forkActivity = (id: string) => {
    const pending = pendingForkFor(id);
    if (pending && continuationTarget(pending)) return 'continue';
    if (pending || busyFor('fork', id)) return 'fork';
  };
  const forkDisabledReason = (
    entry: Pick<ThreadSummary, 'id' | 'projectId' | 'historyVisible'>,
  ) => {
    const activity = forkActivity(entry.id);
    if (activity === 'continue') return t('sidebar:continue_pending');
    if (activity === 'fork') return t('workspace:confirming_the_fork_wait_for_the_receipt_before');
    if (!supportsFork) return t('workspace:this_codex_version_does_not_support_session_forks');
    if (!canControl) return t('workspace:you_can_fork_once_the_connection_recovers_and');
    if (
      entry.projectId !== null &&
      !workspace.projects.find((project) => project.id === entry.projectId)?.available
    )
      return t('workspace:the_project_directory_is_unavailable_restore_access_before');
    if (compatibilityConfirmationRequired(system))
      return t('workspace:confirm_compatibility_with_the_current_codex_version_first');
    if (entry.historyVisible === false || (entry.id === thread?.id && !thread.turns.length))
      return t('workspace:send_the_first_message_to_enable_forking_saved');
    return undefined;
  };
  const forking = Boolean(thread && forkActivity(thread.id));
  const canFork = Boolean(thread?.turns.length && !forkDisabledReason(thread));
  const forkConversation = async (
    entry: Pick<ThreadSummary, 'id' | 'projectId' | 'historyVisible'>,
  ) => {
    if (forkDisabledReason(entry)) return;
    // Only the selected conversation has composer overrides. Other rows inherit their source settings.
    return workspace.run(
      'fork',
      entry.id,
      `/api/threads/${encode(entry.id)}/fork`,
      entry.id === thread?.id ? { settings: workspace.settings } : {},
    );
  };
  const forkThread = () => {
    if (thread && canFork) void forkConversation(thread);
  };
  const offline = workspace.connection !== 'connected';
  const waitingForNetwork = workspace.browserOffline && !workspace.authRequired;
  const reconnecting = workspace.retrying || workspace.reconnecting;
  const selectedReadError =
    workspace.threadReadFailure?.id === workspace.selectedId
      ? workspace.threadReadFailure?.message
      : undefined;
  const openingError =
    workspace.authRequired || workspace.retrying || waitingForNetwork
      ? undefined
      : selectedReadError;
  const loopControlsDisabled = (id: string) =>
    offline || workspace.authRequired || busyFor('loop', id);
  const runLoop = (id: string, path: string, input: object) =>
    run('loop', id, path, input, undefined, { throwOnError: true });
  const compatibilityOperations = workspace.operations.filter(
    (entry) => entry.kind === 'confirmCompatibility' && entry.target === compatibilityTarget,
  );
  const compatibilitySubmitting =
    checkingCompatibility ||
    busyFor('confirmCompatibility', compatibilityTarget) ||
    compatibilityOperations.some(
      (entry) => entry.status === 'accepted' || entry.status === 'dispatching',
    );
  const compatibilityUncertain = compatibilityOperations.some(
    (entry) => entry.status === 'unknown' && !entry.operation?.reconciliation,
  );

  async function refreshStatus(entry?: SavedOperation) {
    if (entry && isUnconfirmedSteer(entry)) {
      await workspace.checkSteer(entry.clientOperationId);
      return;
    }
    if (statusCheck.current) return;
    statusCheck.current = true;
    setCheckingStatus(true);
    try {
      await Promise.all([workspace.refreshSystem(), workspace.refreshThread()]);
      // Reading history may recover a terminal execution. Read its receipt afterwards.
      await workspace.refreshOperations(true);
    } finally {
      statusCheck.current = false;
      setCheckingStatus(false);
    }
  }

  function openDiagnostics(entry?: SavedOperation) {
    const active = document.activeElement;
    diagnosticsReturn.current = sidebarOpen
      ? drawerTrigger.current
      : active instanceof HTMLElement
        ? active
        : null;
    setSidebarOpen(false);
    setFocusedOperationId(entry?.clientOperationId);
    setDiagnosticsOpen(true);
  }
  function closeDiagnostics() {
    setDiagnosticsOpen(false);
    const previous = diagnosticsReturn.current;
    const fallback = sidebarOverlay ? drawerTrigger.current : diagnosticsTrigger.current;
    (previous?.getClientRects().length ? previous : fallback)?.focus({ preventScroll: true });
    diagnosticsReturn.current = null;
  }

  function openRecovery(entry?: SavedOperation) {
    openDiagnostics(entry);
    void refreshStatus(entry);
  }
  function recoveryNotice(entry: SavedOperation) {
    return (
      <div className="pending-notice recovery-notice" role="status">
        <Icon name="alert" size={15} />
        <span>
          <strong>{operationName(entry)}</strong> · {operationReason(entry)}
        </span>
        <Button variant="ghost" size="sm" onClick={() => openRecovery(entry)}>
          {t('errors:recovery_handle_submission')}
        </Button>
      </div>
    );
  }

  async function confirmCurrentCompatibility() {
    if (!canConfirm || compatibilityAttempt.current) return;
    compatibilityAttempt.current = true;
    setCheckingCompatibility(true);
    try {
      const freshSystem = await workspace.refreshSystem();
      const input = compatibilityConfirmationInput(
        compatibilityTarget,
        freshSystem,
        workspace.connection,
        workspace.authRequired,
      );
      if (!input) return;
      // Each explicit confirmation is a new authorization. Old uncertain receipts remain auditable.
      await workspace.run(
        'confirmCompatibility',
        compatibilityTarget,
        '/api/system/compatibility/confirm',
        input,
      );
    } finally {
      compatibilityAttempt.current = false;
      setCheckingCompatibility(false);
    }
  }

  const commandScope = JSON.stringify([
    workspace.projectId,
    workspace.selectedId,
    system?.codexEpoch,
  ]);
  const [loopDialog, setLoopDialog] = useState<string>();
  useEffect(() => setLoopDialog(undefined), [commandScope]);
  const [goalDialog, setGoalDialog] = useState<{ scope: string; initial: string }>();
  useEffect(() => setGoalDialog(undefined), [commandScope]);
  const [recap, setRecap] = useState<{
    scope: string;
    summary: string;
    partial: boolean;
    readAt: number;
  }>();
  useEffect(() => setRecap(undefined), [commandScope]);
  const denialPrompt = useCommandPrompt<string>(commandScope);
  const reviewPrompt = useCommandPrompt<ReviewTarget>(commandScope);
  const [diffDialog, setDiffDialog] = useState<{ scope: string; path: string }>();
  useEffect(() => setDiffDialog(undefined), [commandScope]);
  const slashContext: SlashCommandContext = {
    openDiff: () =>
      setDiffDialog({
        scope: commandScope,
        path: thread
          ? `/api/threads/${encode(thread.id)}/diff`
          : `/api/projects/${encode(project!.id)}/diff`,
      }),
    chooseReviewTarget: reviewPrompt.request,
    chooseDenial: denialPrompt.request,
    openLoops: () => setLoopDialog(commandScope),
    openGoal: (initial) => setGoalDialog({ scope: commandScope, initial }),
    openRecap: (value) => setRecap({ ...value, scope: commandScope }),
    project,
    scopeId: workspace.projectId,
    selectedId: workspace.selectedId,
    thread,
    system,
    connection: workspace.connection,
    authRequired: workspace.authRequired,
    settings: workspace.settings,
    openDraft: workspace.openDraft,
    busy: workspace.busy,
    operations: workspace.operations,
    run: workspace.run,
    onResumeAttempt: () => {
      resumeAttempt.current = `${system?.codexEpoch}:${thread?.id}`;
    },
    refreshThread: workspace.refreshThread,
    openStatus: () => openDiagnostics(),
    exportThread: downloadThreadExport,
    selectPlan: async (task) => {
      const settings: Settings = { ...workspace.settings, collaborationMode: 'plan' };
      workspace.setSettings(settings);
      return !task || sendMessage(task, false, undefined, settings);
    },
    initialize: () => sendMessage('/init', false, undefined, workspace.settings, 'init'),
  };
  const slashContextRef = useRef(slashContext);
  slashContextRef.current = slashContext;
  const slashCommands = createSlashCommands(() => slashContextRef.current);
  const renameCommand = slashCommands.find((command) => command.name === 'rename')!;

  async function sendMessage(
    content: string | { replies: AsyncQuestionReply[]; form: AnswerForm },
    steer: boolean,
    images?: string[],
    settings = workspace.settings,
    taskKind?: 'init',
    skills?: import('../shared/skills').SkillReference[],
    files?: import('../shared/file-references').FileReference[],
    attachments?: import('../shared/attachments').MediaAttachment[],
    recovery?: PendingUserMessage,
    edited = false,
    handoff?: () => void,
  ) {
    if (!canOperate || workspace.restoringSelection || workspace.savingModelDefaults) return false;
    const answerForm = typeof content === 'string' ? undefined : content.form;
    const text = typeof content === 'string' ? content : encodeQuestionReplies(content.replies);
    if (!thread) {
      if (workspace.selectedId || answerForm) return false;
      return workspace.postMessage(
        {
          text,
          images,
          taskKind,
          skills,
          files,
          settings,
          attachmentIds: attachments?.map((item) => item.id),
        },
        attachments,
        recovery,
        edited,
        handoff,
      );
    }
    if (steer && !activeTurn) return false;
    const attachmentIds = attachments?.map((item) => item.id);
    const replacement =
      recovery?.recovery !== 'server'
        ? {}
        : recovery.interrupted
          ? {
              replaceInterrupted: {
                id: recovery.id,
                turnId: recovery.turnId!,
                confirmDuplicate: true as const,
              },
            }
          : { replaceFailedId: recovery.id };
    const body = {
      text,
      images,
      skills,
      files,
      attachmentIds,
      ...replacement,
      ...(steer ? { expectedTurnId: activeTurn!.id } : { settings, taskKind }),
    };
    if (!parseQuestionReplies(text)) {
      const result = await workspace.postMessage(body, attachments, recovery, edited, handoff);
      if (recovery) void workspace.refreshThread(thread.id);
      return result;
    }
    // Question responses keep their dedicated receipt lock and never enter the outbox.
    const operation = await workspace.run(
      steer ? 'steer' : 'send',
      thread.id,
      `/api/threads/${encode(thread.id)}/${steer ? 'steer' : 'turns'}`,
      body,
      { kind: 'send', key: workspace.draftKey, text, images, skills, files, attachments },
      { answerForm },
    );
    return operation?.status === 'acknowledged';
  }

  const questionControlsDisabled =
    !canOperate ||
    !thread?.managed ||
    Boolean(thread.archived) ||
    Boolean(waitingForConfirmation) ||
    busyFor('send') ||
    busyFor('steer') ||
    busyFor('resume');
  const {
    review: answerReview,
    recover: recoverAnswer,
    problem: answerProblem,
  } = useAnswerRecovery(
    thread,
    questionControlsDisabled,
    questionSkips,
    workspace.refreshThread,
    setLocatedQuestion,
  );
  const dismissQuestions = (questionIds: string[]) => {
    if (!thread || questionControlsDisabled) return;
    void workspace.skipQuestions(thread.id, questionIds);
  };
  const locateQuestion = async (question: PendingQuestion, signal: AbortSignal) => {
    if (!thread) return;
    const result = await api.locateQuestion(thread.id, question, signal);
    signal.throwIfAborted();
    questionFocus.current = question;
    if (question.target.kind === 'question') {
      setLocatedQuestion({ threadId: thread.id, location: result });
    }
  };
  const getHistoryCursor = (targetId: string) =>
    history.getHistoryCursor(targetId) ??
    (location?.turn?.id === targetId || location?.turn?.items.some((item) => item.id === targetId)
      ? location?.cursor
      : undefined);
  const waitingQuestion =
    canOpenQuestions && (loadedQuestionCount > 0 || hasNativeQuestions) ? (
      <Status
        status="waitingInput"
        offline={offline}
        onClick={(event) => openQuestions(event.currentTarget)}
      />
    ) : null;
  const updateShortcut = {
    onUpdates: () => openSettings('updates'),
    appVersion: updates.status?.version,
    updateAvailable: Boolean(
      updates.status?.available &&
      !updates.status.available.downgrade &&
      updates.status.available.requestedChannel === updates.status.settings.channel &&
      updates.status.available.version !== updates.status.version,
    ),
    updating: updateActive(updates.status?.run),
  };
  const shellCount = shell.commands.filter(shellActive).length;
  const waitingApproval =
    thread?.status === 'waitingApproval' ||
    attention.some((request) => request.kind === 'approval');
  const questionAction =
    canOpenQuestions &&
    (thread?.history?.olderCursor || skippingQuestions || unconfirmedQuestionSkips) ? (
      <Button
        data-compact-action=""
        variant="ghost"
        size="sm"
        onClick={() => openQuestions(moreActions.current)}
      >
        <Icon name="question" size={16} />
        {t('workspace:check_pending_questions')}
      </Button>
    ) : undefined;
  const waitingInput =
    waitingQuestion ??
    ((attention.some((request) => request.kind === 'answer' && request.target.kind === 'action') ||
      (thread?.status === 'waitingInput' && !waitingApproval)) && (
      <Status status="waitingInput" offline={offline} />
    ));
  const compaction = activeTurn?.items.findLast(
    (item) => item.type === 'contextCompaction' && item.status === 'inProgress',
  );
  const sessionStatus = waitingApproval ? (
    <Status
      status="waitingApproval"
      offline={offline}
      label={compactHeader ? t('workspace:approval_short') : undefined}
    />
  ) : compaction ? (
    <ContextCompaction item={compaction} offline={offline} compact={compactHeader} />
  ) : thread && thread.status !== 'waitingInput' && !(waitingInput && thread.status === 'idle') ? (
    <Status
      status={thread.status}
      offline={offline}
      label={
        compactHeader && thread.status === 'unknown' ? t('workspace:check_status_short') : undefined
      }
    />
  ) : null;
  const goal = thread ? thread.goal : history.thread?.goal;
  const sidebar = (
    <Sidebar
      {...updateShortcut}
      teamsStatus={teams.readFailed ? undefined : teams.status}
      archiveView={workspace.archiveView}
      onArchiveView={workspace.setArchiveView}
      onArchive={(id, archived) => {
        void workspace.archiveThread(id, archived);
      }}
      onContinue={setContinuation}
      onFork={(entry) => {
        void forkConversation(entry).then((operation) => {
          if (operation?.status === 'acknowledged') setSidebarOpen(false);
        });
      }}
      forkDisabledReason={forkDisabledReason}
      forkActivity={forkActivity}
      archiveDisabledReason={(entry) => {
        if (busyFor('archive', entry.id)) return t('common:saving');
        if (!entry.archived && entry.hasActiveLoops) return t('errors:THREAD_ACTIVE_LOOPS');
        if (unsettledFor(entry.id)) return t('workspace:check_the_session_operation_results_first');
        if (!canControl) return t('workspace:available_when_the_connection_recovers');
        if (compatibilityConfirmationRequired(system))
          return t('workspace:confirm_codex_version_compatibility_first');
        if (!system?.capabilities.includes(entry.archived ? 'thread/unarchive' : 'thread/archive'))
          return t('workspace:this_codex_version_does_not_support_this_operation');
        if (
          entry.projectId !== null &&
          !workspace.projects.find((project) => project.id === entry.projectId)?.available
        )
          return t('common:project_directory_unavailable');
        if (!entry.archived && (isActive(entry.status) || entry.pendingActionCount > 0))
          return t('workspace:finish_the_task_and_resolve_pending_requests_before');
        if (!entry.archived && entry.managed && entry.status === 'unknown')
          return t('workspace:session_state_needs_checking_archiving_is_temporarily_unavailable');
        return undefined;
      }}
      projects={workspace.projects}
      unassignedIndex={workspace.unassignedIndex}
      projectsLoaded={workspace.projectsLoaded}
      preferenceScope={workspace.preferenceScope}
      projectId={workspace.projectId}
      onProject={(id) => {
        workspace.setProjectId(id);
        setSidebarOpen(false);
      }}
      projectThreads={workspace.projectThreads}
      selectedId={workspace.selectedId}
      selectedQuestionCount={loadedThread && loadedQuestionCount}
      isUnread={isUnread}
      onSetPinned={workspace.setThreadPinned}
      onSetUnread={workspace.setThreadUnread}
      onThread={(id, projectId) => {
        void workspace.selectThread(id, projectId);
      }}
      onMore={(projectId, cursor) => {
        void workspace.loadProjectThreads(projectId, cursor);
      }}
      onRetry={(projectId) => {
        void workspace.loadProjectThreads(
          projectId,
          workspace.projectThreads[projectId]?.retryCursor,
        );
      }}
      onRefresh={() => {
        void workspace.refreshProjects(true);
      }}
      onAddProject={openAddProject}
      onManageProject={(project) => {
        setSidebarOpen(false);
        setProjectDialog({ kind: 'manage', id: project.id });
      }}
      canManageProjects={!workspace.authRequired}
      onReorderProjects={workspace.reorderProjects}
      onCreate={openNewSession}
      creating={creating}
      canCreate={canCreate}
      offline={offline}
      open={sidebarOpen}
      onClose={() => setSidebarOpen(false)}
    />
  );
  return (
    <WorkspaceLayout
      threadId={thread?.id}
      cwd={thread?.cwd}
      previewEpoch={system && `${system.codexEpoch}:${system.previewAccessRevision}`}
      getHistoryCursor={getHistoryCursor}
    >
      <WorkspaceNavigation
        overlay={sidebarOverlay}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        drawerTrigger={drawerTrigger}
        projectActions={
          <>
            <ControlHint asChild content={shellWorkspace.name} side="top">
              <Button
                ref={shellTrigger}
                variant="ghost"
                size="sm"
                className="shell-entry"
                aria-label={t('workspace:open_shell_panel')}
                aria-expanded={shellOpen && !shellCollapsed}
                onClick={() => {
                  setSidebarOpen(false);
                  setShellOpen(true);
                  setShellCollapsed(false);
                }}
              >
                <Icon name="terminal" size={16} />
                <span>Shell</span>
                {shellCount > 0 && (
                  <span
                    className="shell-entry-count"
                    aria-label={t('workspace:running_shell_commands')}
                  >
                    {shellCount}
                  </span>
                )}
              </Button>
            </ControlHint>
          </>
        }
        collapsedActions={<UpdateShortcut {...updateShortcut} compact />}
        accountUsage={
          <SidebarAccountUsage
            system={system}
            offline={offline}
            settingsOpen={settingsOpen}
            onOpen={() => openSettings('account')}
          />
        }
        settingsAction={<SettingsTrigger open={settingsOpen} onOpen={() => openSettings()} />}
        appActions={
          <>
            <div className="navigation-tasks">
              <BackgroundTasks
                tasks={backgroundTasks}
                runLoop={runLoop}
                loopControlsDisabled={loopControlsDisabled}
                onOpenLoopThread={(task) => {
                  setSidebarOpen(false);
                  void workspace.selectThread(task.threadId, task.projectId ?? UNASSIGNED_SCOPE);
                }}
                onDetails={(cloneId) => {
                  setSidebarOpen(false);
                  setProjectDialog({ kind: 'add', cloneId });
                }}
              />
            </div>
            <DevPreview />
            <DiagnosticsEntry
              trigger={diagnosticsTrigger}
              connection={workspace.connection}
              count={workspace.operations.length}
              open={diagnosticsOpen}
              onOpen={() => (diagnosticsOpen ? closeDiagnostics() : openDiagnostics())}
            />
          </>
        }
      >
        {sidebar}
      </WorkspaceNavigation>
      <main
        className={`main-panel${shellOpen && !shellCollapsed ? ' shell-visible' : ''}`}
        inert={sidebarOpen}
      >
        <header
          ref={header}
          className="topbar"
          tabIndex={-1}
          data-compact={compactHeader || undefined}
        >
          <div className="topbar-title">
            <Button
              ref={drawerTrigger}
              className="mobile-only"
              variant="ghost"
              size="icon"
              aria-label={t('workspace:open_projects_and_sessions')}
              aria-haspopup="dialog"
              aria-expanded={sidebarOpen}
              aria-controls="workspace-navigation"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={20} strokeWidth={1.7} aria-hidden="true" />
              {needsDiagnostics && <span className="navigation-signal" data-attention="" />}
            </Button>
            <div className="workspace-heading">
              <div className="breadcrumb">
                <ControlHint asChild content={project?.name} side="bottom" align="start">
                  <span className="breadcrumb-project">
                    {!workspace.projectsLoaded
                      ? t('common:loading')
                      : (project?.name ?? t('common:unassigned'))}
                  </span>
                </ControlHint>
                {compactHeader ? (
                  <div className="topbar-attention">{sessionStatus}</div>
                ) : (
                  <ChevronRight size={14} strokeWidth={1.6} aria-hidden="true" />
                )}
              </div>
              {thread ? (
                <ThreadTitle
                  key={`${thread.projectId}:${thread.id}`}
                  title={thread.title || t('workspace:new_session')}
                  rename={renameCommand}
                  pending={Boolean(
                    thread &&
                    workspace.operations.some(
                      (entry) => entry.kind === 'rename' && blocksTarget(entry, thread.id),
                    ),
                  )}
                />
              ) : (
                <h1>
                  {workspace.selectedId
                    ? (history.thread?.title ??
                      workspace.threads.find((entry) => entry.id === workspace.selectedId)?.title ??
                      t('common:loading_session'))
                    : t('workspace:new_session')}
                </h1>
              )}
            </div>
          </div>
          <div className="topbar-status">
            {!compactHeader && sessionStatus}
            {waitingInput}
            {thread?.forkedFromId && (
              <ControlHint
                className="topbar-source"
                id="thread-source-hint"
                content={t('workspace:return_to_original_session')}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('workspace:return_to_original_session')}
                  aria-describedby="thread-source-hint"
                  onClick={() => {
                    void workspace.selectThread(thread.forkedFromId!);
                  }}
                >
                  <ArrowLeft size={16} />
                </Button>
              </ControlHint>
            )}
            <TeamsEntry teams={teams} />
            {approvalButton}
            <HeaderActions
              compact={compactHeader}
              trigger={moreActions}
              overflow={
                thread && !historyForbidden ? (
                  <>
                    {questionAction}
                    <Button
                      variant="ghost"
                      size="sm"
                      data-compact-action=""
                      aria-haspopup="dialog"
                      onClick={() => setThreadPanel({ threadId: thread.id, kind: 'instructions' })}
                    >
                      <FileText size={16} aria-hidden />
                      {t('instructions:session')}
                    </Button>
                    {teams.status?.enabled && (
                      <Button
                        variant="ghost"
                        size="sm"
                        data-compact-action=""
                        aria-haspopup="dialog"
                        onClick={() => setThreadPanel({ threadId: thread.id, kind: 'setup' })}
                      >
                        <ListChecks size={16} aria-hidden />
                        {t('teamRoles:setup')}
                      </Button>
                    )}
                    {thread.historyVisible && (
                      <SessionNotifications
                        key={thread.id}
                        muted={Boolean(thread.notificationsMuted)}
                        disabled={offline}
                        onChange={(enabled) => workspace.setThreadNotifications(thread.id, enabled)}
                      />
                    )}
                    <div className="topbar-context" data-compact-action="">
                      <details className="workspace-directory" key={thread.id}>
                        <summary>{t('common:working_directory')}</summary>
                        <code>{thread.cwd}</code>
                      </details>
                      <strong>Thread ID</strong>
                      <ThreadId id={thread.id} />
                    </div>
                  </>
                ) : (
                  questionAction
                )
              }
            >
              {workspace.selectedId && <DevPreview threadId={workspace.selectedId} />}
              <ControlHint
                asChild
                content={t('composer:skills_title')}
                side="bottom"
                suppressed={compactHeader}
              >
                <Button
                  className="topbar-skills"
                  aria-label={t('composer:skills_title')}
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={
                    workspace.restoringSelection ||
                    Boolean(workspace.selectedId && !thread) ||
                    !(workspace.projectId === UNASSIGNED_SCOPE || project?.available)
                  }
                  onClick={() => setSkillsRequest((value) => value + 1)}
                >
                  <Icon name="skill" size={16} />
                  <span>{t('composer:skills_title')}</span>
                </Button>
              </ControlHint>
              {compactHeader && thread?.forkedFromId && (
                <Button
                  data-compact-action=""
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void workspace.selectThread(thread.forkedFromId!);
                  }}
                >
                  <ArrowLeft size={16} aria-hidden="true" />
                  {t('workspace:return_to_original_session')}
                </Button>
              )}
            </HeaderActions>
          </div>
        </header>
        {backToBrief && (
          <Button
            className="teams-strip leader-return"
            variant="ghost"
            size="sm"
            onClick={backToBrief}
          >
            <ArrowLeft size={16} aria-hidden />
            {t('teams:backToBrief')}
          </Button>
        )}
        {teams.status?.inbox && teams.status.inbox.threadId === workspace.selectedId ? (
          <LeaderEntry teams={teams} />
        ) : (
          compactHeader && <TeamsEntry teams={teams} strip />
        )}
        {!workspace.authRequired && <AgentNotifications notifications={workspace.notifications} />}
        {approvalsOpen && (
          <ApprovalsDialog
            key={workspace.selectedId}
            source={thread?.id === workspace.selectedId ? thread?.id : undefined}
            onOpenDelegation={({ threadId, projectId }) => {
              approvals.setView('counts');
              void workspace.selectThread(threadId, scopeKey(projectId));
            }}
            approvals={approvals}
            projects={workspace.projects}
            scope={workspace.projectId}
            connected={canControl}
            canOperate={canControl && !compatibilityConfirmationRequired(system)}
            busy={workspace.busy}
            operations={workspace.operations}
            onRefresh={() => {
              approvals.refresh();
              void workspace.refreshOperations(true);
            }}
            onRecover={(entry) => {
              approvals.setView('counts');
              openRecovery(entry);
            }}
            onOpenThread={(entry) => {
              approvalSource.current = {
                threadId: entry.threadId,
                actionId: entry.action.actionId,
              };
              approvals.setView('counts');
              void workspace.selectThread(entry.threadId, scopeKey(entry.projectId));
            }}
            onResolve={workspace.resolveAction}
          />
        )}
        {questionsOpen && thread && questions && (
          <PendingQuestionsDialog
            key={thread.id}
            threadId={thread.id}
            state={questions}
            canDismiss={!questionControlsDisabled}
            skips={questionSkips}
            skipping={skippingQuestions}
            unconfirmed={unconfirmedQuestionSkips}
            tracking={thread.questionTracking}
            onClose={closeQuestions}
            onLocate={locateQuestion}
            onDismiss={(id) => dismissQuestions([id])}
          />
        )}
        <div className="workspace-notices">
          {teamSource && !historyForbidden && (
            <TeamSourceJump
              source={teamSource}
              history={history}
              onDone={() => setTeamSource(undefined)}
            />
          )}
          {notificationTarget?.target.kind === 'agent' && !workspace.authRequired && (
            <AgentNotificationJump
              workspace={workspace}
              history={history}
              destination={notificationTarget}
              blocked={sidebarOpen || notificationSettingsOpen || compatibilityDialogOpen}
            />
          )}
          {workspace.authRequired ? (
            <div className="error-banner persistent-banner" role="alert">
              <Icon name="alert" />
              <span>{t('workspace:your_login_has_expired_disconnecting_this_page_does')}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  // Notification URLs are consumed before the initial project read can fail.
                  const destination = workspace.notifications.pendingDestination;
                  if (destination) {
                    window.history.replaceState(
                      window.history.state,
                      '',
                      notificationURL(destination),
                    );
                  }
                  window.location.reload();
                }}
              >
                {t('workspace:reopen_login')}
              </Button>
            </div>
          ) : (
            <>
              {offline && (
                <div className="connection-banner" role="status">
                  <WifiOff size={16} aria-hidden="true" />
                  <span>
                    {waitingForNetwork
                      ? t('workspace:offline_retry')
                      : t('workspace:live_connection_showing_the_last_known_state', {
                          v0:
                            workspace.connection === 'connecting'
                              ? t('workspace:connecting')
                              : t('workspace:disconnected_reconnecting'),
                        })}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={reconnecting}
                    onClick={workspace.retryConnection}
                  >
                    {reconnecting ? t('workspace:retrying') : t('workspace:reconnect_now')}
                  </Button>
                </div>
              )}
              {!offline && thread && selectedReadError && (
                <div className="connection-banner" role="alert">
                  <Icon name="alert" />
                  <span>{displayMessage(selectedReadError)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={workspace.retrying}
                    onClick={workspace.retryConnection}
                  >
                    {workspace.retrying ? t('workspace:retrying') : t('conversation:resynchronize')}
                  </Button>
                </div>
              )}
              {system && (!system.ready || system.authenticated === false) && (
                <div className="error-banner persistent-banner" role="alert">
                  <Icon name="alert" />
                  <span>
                    {t('workspace:codex_is_unavailable', {
                      v0:
                        system.error ??
                        (system.authenticated === false
                          ? t('errors:log_in_to_codex_on_the_server_computer')
                          : t(
                              'workspace:check_the_codex_installation_authentication_and_service_on',
                            )),
                    })}
                  </span>
                </div>
              )}
              <CompatibilityNotice
                system={system}
                onOpenChange={setCompatibilityDialogOpen}
                canConfirm={canConfirm}
                submitting={compatibilitySubmitting}
                uncertain={compatibilityUncertain}
                error={displayMessage(workspace.error)}
                onRefresh={() => {
                  void workspace.refreshSystem();
                  void workspace.refreshOperations();
                }}
                onConfirm={() => {
                  void confirmCurrentCompatibility();
                }}
                onReconfirm={() => {
                  void confirmCurrentCompatibility();
                }}
              />
            </>
          )}
          {system?.demo && (
            <div className="demo-banner">
              {t('workspace:simulation_mode_results_come_from_the_explicitly_enabled')}
            </div>
          )}
        </div>
        {workspace.error && (
          <div className="error-banner dismissible" role="alert">
            <div>
              <span>{displayMessage(workspace.error)}</span>
              {messageDetails(workspace.error) && (
                <details className="error-technical">
                  <summary>{t('common:technical_details')}</summary>
                  <pre>{messageDetails(workspace.error)}</pre>
                </details>
              )}
              {workspace.errorDetails !== undefined && (
                <details className="raw-details">
                  <summary>{t('workspace:error_details')}</summary>
                  <pre>{JSON.stringify(workspace.errorDetails, null, 2)}</pre>
                </details>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('workspace:dismiss_error')}
              onClick={workspace.clearError}
            >
              <Icon name="close" size={15} />
            </Button>
          </div>
        )}
        {workspace.operations
          .filter((entry) => entry.mutation)
          .map((entry) => (
            <div
              className="archive-notice mutation-notice"
              role="status"
              key={entry.clientOperationId}
            >
              {entry.kind === 'rename' ? <Pencil size={16} /> : <Icon name="archive" size={16} />}
              <span>
                {entry.kind === 'rename'
                  ? entry.status === 'unknown'
                    ? t('workspace:rename_result_awaiting_confirmation')
                    : t('workspace:saving_session_name')
                  : entry.mutation!.archived
                    ? entry.status === 'unknown'
                      ? t('workspace:archive_result_awaiting_confirmation')
                      : t('workspace:archiving_session')
                    : entry.status === 'unknown'
                      ? t('workspace:unarchive_result_awaiting_confirmation')
                      : t('workspace:unarchiving')}
              </span>
              {entry.status === 'unknown' && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={checkingStatus}
                  onClick={() => void refreshStatus()}
                >
                  {checkingStatus ? t('common:checking') : t('workspace:check_submission')}
                </Button>
              )}
            </div>
          ))}
        {thread?.archived && (
          <div className="archive-notice" role="status">
            <Icon name="archive" size={18} />
            <div>
              <strong>{t('workspace:this_session_is_archived')}</strong>
              <p>{t('workspace:history_is_preserved_unarchive_to_continue_the_conversation')}</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={
                !canOperate ||
                unsettledFor(thread.id) ||
                busyFor('archive') ||
                !system?.capabilities.includes('thread/unarchive')
              }
              onClick={() => {
                void workspace.archiveThread(thread.id, false);
              }}
            >
              {busyFor('archive') ? t('common:saving') : t('common:unarchive')}
            </Button>
          </div>
        )}
        {!workspace.projectsLoaded && !workspace.selectedId ? (
          <div className="workspace-loading" role="status">
            <img src="/covro.svg" alt="Covro" width="40" height="40" />
            {workspace.authRequired ? null : !workspace.retrying &&
              (workspace.projectsError || waitingForNetwork) ? (
              <>
                {!waitingForNetwork && <span>{displayMessage(workspace.projectsError)}</span>}
                <Button variant="secondary" onClick={workspace.retryConnection}>
                  {t('conversation:retry_loading')}
                </Button>
              </>
            ) : (
              <>
                {t('sidebar:loading_projects')}
                <div className="history-skeleton" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
              </>
            )}
          </div>
        ) : (
          <Conversation
            knownPeers={diagnosticThreads}
            thread={history.thread}
            locatedQuestion={location}
            failedMessages={
              (thread && !thread.archived) || workspace.firstPending.length
                ? {
                    messages: thread?.pendingMessages ?? workspace.firstPending,
                    local: (id) => workspace.outbox.get(id),
                    open: (id) => void workspace.selectThread(id, workspace.projectId),
                    disabled:
                      !canOperate ||
                      Boolean(thread && !thread.managed) ||
                      waitingForMessage ||
                      busyFor('send') ||
                      busyFor('steer') ||
                      workspace.restoringSelection ||
                      workspace.savingModelDefaults,
                    activeTurnId: activeTurn?.id,
                    activeThreadId: thread?.id,
                    answerProblem,
                    onRecoverAnswer: (failure) =>
                      recoverAnswer({ ...failure, form: workspace.answerForm(failure.id) }),
                    onRetry: (failure, content, edited) =>
                      sendMessage(
                        content.text ?? '',
                        Boolean(activeTurn),
                        content.images,
                        workspace.settings,
                        undefined,
                        content.submittedSkills,
                        content.submittedFileInput?.files,
                        content.attachments,
                        failure,
                        edited,
                      ),
                    onDelete: async (failure) => {
                      if (await workspace.deleteFailedMessage(failure)) {
                        workspace.forgetLocalFailure(failure.id);
                      }
                    },
                  }
                : undefined
            }
            retryControls={{
              disabled: !canOperate || !thread?.managed || Boolean(thread?.archived),
              busy: busyFor('retry') || busyFor('cancelRetry'),
              onCancel: () => {
                if (thread?.capacityRetry)
                  void workspace.run(
                    'cancelRetry',
                    thread.id,
                    `/api/threads/${encode(thread.id)}/retry/cancel`,
                    { expectedTurnId: thread.capacityRetry.rootTurnId },
                  );
              },
              onRetry: (turnId) => {
                if (thread)
                  void workspace.run(
                    'retry',
                    thread.id,
                    `/api/threads/${encode(thread.id)}/retry`,
                    {
                      expectedTurnId: turnId,
                      settings: workspace.settings,
                    },
                  );
              },
            }}
            history={{
              cached: history.cached,
              cacheExhausted: history.cacheExhausted,
              onLoadCachedOlder: history.loadCachedOlder,
              syncError: !thread ? openingError : undefined,
              waitingForNetwork,
              loading: history.loading,
              error: history.error,
              onLoadOlder: history.loadOlder,
              opening: Boolean(workspace.selectedId && !thread),
              openingError: !thread ? openingError : undefined,
              onRetryOpen: () => {
                if (workspace.authRequired || workspace.retrying) return;
                if (history.error && !waitingForNetwork) void history.loadOlder();
                if (!thread || !history.error) workspace.retryConnection();
              },
            }}
            readingEnabled={
              !sidebarOpen &&
              !projectDialog &&
              !continuation &&
              !diagnosticsOpen &&
              !settingsOpen &&
              !teams.open &&
              !questionsOpen &&
              !approvalsOpen &&
              !workspace.authRequired &&
              !compatibilityDialogOpen
            }
            onReadCompleted={
              !selectedMarkId || (selectedMarkId === workspace.entryMarkId && !history.cached)
                ? markCompletedRead
                : undefined
            }
            offline={offline}
            emptyState={
              <WorkspaceStart
                projects={workspace.projects}
                project={project}
                draft={!workspace.selectedId && !history.thread && !workspace.restoringSelection}
                disabled={
                  workspace.authRequired || workspace.firstMessages.includes(workspace.projectId)
                }
                onSelect={workspace.setProjectId}

                threadReady={Boolean(history.thread)}
                needsProject={workspace.projectsLoaded && workspace.projects.length === 0}
                canAddProject={!workspace.authRequired}
                onAddProject={openAddProject}
              />
            }
            questionControls={{
              tracking: thread?.questionTracking,
              skips: questionSkips,
              onDismiss: dismissQuestions,
              disabled: questionControlsDisabled,
              review: answerReview,
              activeTurnId: activeTurn?.id,
              latestTurnId: thread?.turns.at(-1)?.id,
              onReply: async (replies, form) => sendMessage({ replies, form }, Boolean(activeTurn)),
            }}
          />
        )}
        <div className="bottom-region">
          {actions.length > 0 && (
            <div
              className="pending-actions"
              aria-label={t('workspace:pending_requests')}
              {...pendingApprovalFocus}
            >
              {actions.map((action) => (
                <div className="action-recovery-group" key={action.actionId}>
                  <ActionCard
                    action={action}
                    disabled={
                      !canOperate ||
                      busyFor('resolve', action.actionId) ||
                      unsettledFor(action.actionId)
                    }
                    onResolve={(resolution) => {
                      void workspace.resolveAction(action.actionId, resolution);
                    }}
                  />
                  {workspace.operations
                    .filter((entry) => blocksTarget(entry, action.actionId))
                    .map((entry) => (
                      <div key={entry.clientOperationId}>{recoveryNotice(entry)}</div>
                    ))}
                </div>
              ))}
            </div>
          )}
          {workspace.storageWarning && (
            <p role="alert" className="inline-error">
              {t('conversation:storage_warning')}
            </p>
          )}
          {waitingForMessage &&
            !workspace.operations.some(
              (entry) =>
                blocksMessage(entry, thread?.id ?? workspace.projectId, steering) &&
                busyFor(entry.kind, entry.target),
            ) && (
              <div className="pending-notice" role="status">
                <Icon name="alert" size={15} />
                <span>
                  {blockingOperation ? (
                    <>
                      <strong>{operationName(blockingOperation)}</strong> ·{' '}
                      {operationReason(blockingOperation)}
                    </>
                  ) : !thread ? (
                    t('workspace:the_new_session_submission_is_unconfirmed_check_it')
                  ) : pendingFork ? (
                    t('workspace:the_fork_result_is_unconfirmed_check_the_submission')
                  ) : (
                    t('workspace:the_submission_result_is_unconfirmed_check_it_or')
                  )}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={checkingSubmission}
                  aria-expanded={diagnosticsOpen}
                  aria-controls="diagnostics-panel"
                  onClick={() => {
                    openRecovery(blockingOperation);
                  }}
                >
                  {checkingSubmission ? t('common:checking') : t('workspace:check_submission')}
                </Button>
                {thread && !pendingFork && (
                  <Button variant="secondary" size="sm" disabled={!canFork} onClick={forkThread}>
                    {t('common:fork_into_a_new_session')}
                  </Button>
                )}
              </div>
            )}
          {goal && (
            <GoalBanner
              goal={goal}
              stale={
                !thread?.managed ||
                thread.archived ||
                offline ||
                !system?.ready ||
                thread.status === 'unknown'
              }
              onManage={
                thread ? () => setGoalDialog({ scope: commandScope, initial: '' }) : undefined
              }
            />
          )}
          {loopDialog === commandScope && thread && (
            <SessionLoopDialog
              thread={thread}
              onClose={() => setLoopDialog(undefined)}
              disabled={loopControlsDisabled(thread.id)}
              run={(id, path, input) =>
                runLoop(id, path, {
                  ...input,
                  ...(path.endsWith('/loops') ? { settings: workspace.settings } : {}),
                })
              }
            />
          )}
          {goalDialog?.scope === commandScope && thread && (
            <ThreadGoalDialog
              key={`goal:${commandScope}`}
              threadId={thread.id}
              initial={goalDialog.initial}
              onClose={() => setGoalDialog(undefined)}
              run={(input) =>
                workspace.run('goal', thread.id, `/api/threads/${encode(thread.id)}/goal`, input)
              }
              stoppingDisabled={
                !canOperate ||
                !thread.managed ||
                Boolean(thread.archived) ||
                workspace.busy.includes(`goal:${thread.id}`) ||
                workspace.operations.some((op) => op.kind === 'goal' && blocksTarget(op, thread.id))
              }
              disabled={
                !canOperate ||
                !thread.managed ||
                Boolean(thread.archived) ||
                Boolean(activeTurn) ||
                Boolean(waitingForConfirmation) ||
                workspace.busy.includes(`goal:${thread.id}`)
              }
            />
          )}
          {recap?.scope === commandScope && (
            <CommandDialog
              open
              title={t('commands:recapTitle')}
              onClose={() => setRecap(undefined)}
              wide
            >
              <p>{t('commands:recapNotice')}</p>
              {recap.partial && <p role="status">{t('commands:recapPartial')}</p>}
              <div className="command-action-content recap-content">{recap.summary}</div>
            </CommandDialog>
          )}
          {denialPrompt.open && thread && (
            <GuardianDenialsDialog
              key={`approve:${commandScope}`}
              threadId={thread.id}
              onChoose={denialPrompt.finish}
              disabled={!canOperate || Boolean(activeTurn) || Boolean(waitingForConfirmation)}
            />
          )}
          <ReviewTargetDialog
            key={`review:${commandScope}`}
            open={reviewPrompt.open}
            onChoose={reviewPrompt.finish}
            disabled={
              !canOperate ||
              Boolean(activeTurn) ||
              Boolean(waitingForConfirmation) ||
              !thread?.managed ||
              Boolean(thread.archived)
            }
          />
          {diffDialog?.scope === commandScope && (
            <WorkspaceDiffDialog
              key={`diff:${commandScope}`}
              path={diffDialog.path}
              onClose={() => setDiffDialog(undefined)}
            />
          )}
          <Composer
            offline={offline || !system?.ready}
            focusRequest={composerFocusRequest}
            skillsRequest={skillsRequest}
            commands={slashCommands}
            thread={thread}
            threadLoading={workspace.restoringSelection || Boolean(workspace.selectedId && !thread)}
            draftKey={workspace.draftKey}
            draftCreationId={workspace.draftCreationId}
            skillsUnavailable={
              !system?.ready
                ? t('composer:skills_not_ready')
                : workspace.connection !== 'connected'
                  ? t('composer:skills_offline')
                  : undefined
            }
            projectId={
              workspace.projectId === UNASSIGNED_SCOPE
                ? UNASSIGNED_SCOPE
                : project?.available
                  ? project.id
                  : undefined
            }
            runtimeKey={
              system?.ready && workspace.connection === 'connected'
                ? String(system.codexEpoch)
                : undefined
            }
            settings={workspace.settings}
            models={system?.models ?? []}
            onSettings={workspace.setSettings}
            onLiveSettings={workspace.updateLiveSettings}
            liveSettingsPending={Boolean(thread && busyFor('liveSettings'))}
            onSaveModelDefaults={workspace.saveModelDefaults}
            savingModelDefaults={workspace.savingModelDefaults}
            disabled={
              !canOperate ||
              workspace.restoringSelection ||
              waitingForMessage ||
              Boolean(thread?.archived)
            }
            canInterrupt={
              canControl &&
              Boolean(thread?.managed && (activeTurn || thread.capacityRetry?.status === 'waiting'))
            }
            submitting={
              workspace.firstMessages.includes(workspace.projectId) ||
              busyFor('send') ||
              busyFor('steer')
            }
            interrupting={busyFor('interrupt')}
            resuming={busyFor('resume')}
            canResume={!resumeBlocked}
            resumeAttempted={resumeAttempt.current === `${system?.codexEpoch}:${thread?.id}`}
            canFork={canFork}
            forking={forking}
            onFork={forkThread}
            onResume={() => resumeThread('manual')}
            onInterrupt={() => {
              if (thread?.capacityRetry?.status === 'waiting') {
                void workspace.run(
                  'cancelRetry',
                  thread.id,
                  `/api/threads/${encode(thread.id)}/retry/cancel`,
                  { expectedTurnId: thread.capacityRetry.rootTurnId },
                );
                return;
              }
              if (thread && activeTurn)
                void workspace.run(
                  'interrupt',
                  thread.id,
                  `/api/threads/${encode(thread.id)}/interrupt`,
                  { expectedTurnId: activeTurn.id },
                );
            }}
            onSend={(text, steer, images, skills, files, attachments, handoff) =>
              sendMessage(
                text,
                steer,
                images,
                workspace.settings,
                undefined,
                skills,
                files,
                attachments,
                undefined,
                false,
                handoff,
              )
            }
          />
        </div>
        <ShellPanel
          open={shellOpen}
          context={shellWorkspace}
          threads={diagnosticThreads}
          shell={shell}
          canExecute={canOperate && Boolean(system?.capabilities.includes('command/exec'))}
          collapsed={shellCollapsed}
          onCollapse={() => setShellCollapsed((value) => !value)}
          onClose={() => {
            setShellOpen(false);
            const target = sidebarOverlay ? drawerTrigger.current : shellTrigger.current;
            (target?.getClientRects().length ? target : header.current)?.focus({
              preventScroll: true,
            });
          }}
        />
      </main>
      {continuation && (
        <ContinueInProjectDialog
          source={continuation}
          projects={workspace.projects}
          disabledReason={forkDisabledReason(continuation)}
          onAdd={(onRegistered) => setProjectDialog({ kind: 'add', onRegistered })}
          onClose={() =>
            setContinuation((current) => (current === continuation ? undefined : current))
          }
          onContinue={async (targetProjectId) => {
            const op = await workspace.run(
              'fork',
              continuation.id,
              `/api/threads/${encode(continuation.id)}/continue-in-project`,
              { targetProjectId },
              undefined,
              {
                throwOnError: true,
                forkProjectId: targetProjectId,
                actionContext: {
                  threadId: continuation.id,
                  projectId: continuation.projectId,
                  title: continuation.title,
                },
              },
            );
            if (op?.status === 'acknowledged') setSidebarOpen(false);
            return op;
          }}
        />
      )}
      {projectDialog && (projectDialog.kind === 'add' || managedProject) && (
        <ProjectDialog
          key={projectDialog.kind === 'add' ? (projectDialog.cloneId ?? 'add') : projectDialog.id}
          tasks={backgroundTasks}
          cloneId={projectDialog.kind === 'add' ? projectDialog.cloneId : undefined}
          project={managedProject}
          disabled={workspace.authRequired}
          onAdd={(input) =>
            workspace.addProject(
              input,
              projectDialog.kind === 'add' ? projectDialog.onRegistered : undefined,
            )
          }
          onImported={(id) =>
            workspace.openImportedProject(
              id,
              projectDialog.kind === 'add' ? projectDialog.onRegistered : undefined,
            )
          }
          onRename={workspace.renameProject}
          onRemove={workspace.removeProject}
          onClose={() =>
            setProjectDialog((current) => (current === projectDialog ? undefined : current))
          }
        />
      )}
      <Diagnostics
        system={system}
        connection={workspace.connection}
        operations={workspace.operations}
        thread={thread}
        selectedId={workspace.selectedId}
        projectId={workspace.projectId}
        projects={workspace.projects}
        threads={diagnosticThreads}
        focusedOperationId={focusedOperationId}
        onOpenThread={(id, projectId) => {
          setDiagnosticsOpen(false);
          setSidebarOpen(false);
          void workspace.selectThread(id, projectId === null ? UNASSIGNED_SCOPE : projectId);
        }}
        threadReadFailed={Boolean(workspace.threadReadFailure?.id === workspace.selectedId)}
        busy={workspace.busy}
        open={diagnosticsOpen}
        onDismiss={closeDiagnostics}
        inert={sidebarOpen}
        refreshing={checkingStatus}
        onDiscardMissing={workspace.discardMissingOperation}
        onRefresh={(entry) => {
          void refreshStatus(entry);
          if (offline) workspace.retryConnection();
        }}
        onReconcile={(id) => {
          void workspace
            .run('reconcile', id, `/api/operations/${encode(id)}/reconcile`, {
              confirmEnded: true,
            })
            .then((operation) => {
              if (operation?.status === 'acknowledged') return refreshStatus();
            });
        }}
      />
      {teams.open &&
        teams.inbox &&
        teams.inbox === workspace.selectedId &&
        !workspace.authRequired && (
          <LeaderInbox
            teams={teams}
            approvals={leaderApprovals}
            onSource={(source) => {
              teams.client.visit(false);
              workspace.clearNotificationTarget();
              if (source.turnId || source.itemId) setTeamSource(source);
              void workspace.selectThread(source.threadId, scopeKey(source.projectId));
            }}
          />
        )}
      {teams.open && !teams.inbox && (
        <TeamsDialog
          projects={workspace.projects}
          projectId={workspace.projectId}
          teams={teams}
          onSource={(source) => {
            teams.client.visit(false);
            workspace.clearNotificationTarget();
            if (source.turnId || source.itemId) setTeamSource(source);
            void workspace.selectThread(source.threadId, scopeKey(source.projectId));
          }}
        />
      )}
      {thread &&
        threadPanel?.threadId === thread.id &&
        threadPanel.kind === 'setup' &&
        !historyForbidden &&
        teams.status?.enabled && (
          <TeamSetupDialog
            key={thread.id}
            threadId={thread.id}
            projectId={thread.projectId}
            projectName={project?.id === thread.projectId ? project.name : undefined}
            onClose={() => setThreadPanel(undefined)}
            onOpen={(teamId) => {
              setThreadPanel(undefined);
              teams.client.visit(true);
              teams.client.choose(teamId);
            }}
          />
        )}
      {thread &&
        threadPanel?.threadId === thread.id &&
        threadPanel.kind === 'instructions' &&
        !historyForbidden && (
          <InstructionEditor
            key={thread.id}
            scope="session"
            threadId={thread.id}
            name={thread.title || t('sidebar:untitled_session')}
            offline={offline}
            onClose={() => setThreadPanel(undefined)}
          />
        )}
      <SettingsDialog
        teams={teams}
        threadId={workspace.selectedId}
        page={settingsPage}
        onPageChange={setSettingsPage}
        system={system}
        offline={offline}
        backupsAvailable
        notifications={workspace.notifications}
        updates={updates}
      />
    </WorkspaceLayout>
  );
}
