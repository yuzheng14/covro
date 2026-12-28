import { scrollToConversationEnd } from '../lib/conversation-focus';
import { sessionMessagePeerId } from '../../shared/session-message';
import { api } from '../lib/api';
import { readableError } from '../lib/utils';
import { submittedConversation, type SubmittedItem } from '../lib/pending-user-messages';
import { ActionCard } from './ActionCard';
import { CapacityRetryNotice, type CapacityRetryControls } from './CapacityRetryNotice';
import { ModelCapacityNotice } from './ModelCapacityNotice';
import {
  isCapacityTurnError,
  isModelCapacityError,
  upstreamRetryAttempt,
} from '../../shared/turn-errors';
import { message, displayMessage } from '../i18n/messages';
import { t, currentLocale } from '../i18n';
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AsyncQuestionReply, ItemView, ThreadView, TurnView } from '../../shared/types';
import { AsyncQuestionCard, type AsyncQuestionControls } from './AsyncQuestionCard';
import { asyncQuestionId } from '../../shared/async-questions';
import {
  canTrackQuestions,
  indexQuestionReplies,
  type QuestionLocation,
} from '../../shared/pending-questions';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { isActive, Status } from './Status';
import { AutoReviewCard } from './AutoReviewCard';
import { CollapsibleActivity } from './CollapsibleActivity';
import { CommandOutputCopyButton } from './CommandOutputCopyButton';
import { ActivityGroup, activityLabels } from './ActivityGroup';
import { formatTurnDuration } from '../lib/turn-timing';
import { activityTarget, activityFailed, groupConversationItems } from '../lib/activity-groups';
import { readingPosition, readingTarget, type ReadingPosition } from '../lib/reading-position';
import { ContextCompaction } from './ContextCompaction';
import { TurnCompletion } from './TurnCompletion';

import { MarkdownContent as TextContent } from './MarkdownContent';
import { ImagePreviewProvider } from './ImagePreview';
import { UserMessage } from './UserMessage';
import { FailedMessages, type FailureControls } from './FailedMessageActions';
import { AgentNotificationCard } from './AgentNotificationCard';
import { AgentSessionMessage } from './AgentSessionMessage';
import { StickyPrompt } from './StickyPrompt';
import { FilePath } from './FilePath';
import { useDiffPreview } from './FilePreviewProvider';
import { useAgentMessageTitles } from '../hooks/useAgentMessageTitles';

// Toggling the jump button during a scroll must not parse every previous reply again.
const ReplyText = memo(TextContent);

const activityStatusLabels: Record<string, string> = {
  get completed() {
    return t('common:completed');
  },
  get inProgress() {
    return t('common:running');
  },
  get running() {
    return t('common:running');
  },
  get failed() {
    return t('common:failed');
  },
  get declined() {
    return t('common:denied');
  },
  get interrupted() {
    return t('common:interrupted');
  },
};

function Activity({
  item,
  streaming,
  threadId,
  turnId,
}: {
  item: ItemView;
  streaming: boolean;
  threadId: string;
  turnId: string;
}) {
  const target = activityTarget(item);
  const status = activityFailed(item) ? 'failed' : item.status;
  return (
    <CollapsibleActivity
      className={`activity${item.type === 'commandExecution' ? ' activity-command' : ''}${status === 'failed' ? ' activity-failed' : ''}`}
      label={
        target
          ? t('conversation:activityWithCommand', {
              label: activityLabels[item.type] ?? item.type,
              command: target,
            })
          : (activityLabels[item.type] ?? item.type)
      }
      summary={
        <>
          <Icon name={item.type === 'fileChange' ? 'code' : 'terminal'} size={16} />
          <span className="activity-description">
            <span className="activity-label">{activityLabels[item.type] ?? item.type}</span>
            {target && <code className="command-summary">{target}</code>}
          </span>
          <span className="activity-status">
            {status ? (activityStatusLabels[status] ?? status) : ''}
          </span>
        </>
      }
    >
      {item.outputDeferred
        ? () => (
            <DeferredActivityBody
              key={item.id}
              revision={[item.status, item.outputLength, item.truncated].join(':')}
              threadId={threadId}
              turnId={turnId}
              itemId={item.id}
            />
          )
        : () => <ActivityBody turnId={turnId} item={item} streaming={streaming} />}
    </CollapsibleActivity>
  );
}

function DeferredActivityBody({
  threadId,
  turnId,
  itemId,
  revision,
}: {
  threadId: string;
  turnId: string;
  itemId: string;
  revision: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ item?: ItemView; error?: string }>();
  const refresh = useRef<() => void>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    // Coalesce output deltas while an expanded card is reading. A fast
    // stream must neither starve a slow response nor replace the copy button.
    let reading = false;
    let dirty = false;
    let timer: number | undefined;
    async function read() {
      if (reading) {
        dirty = true;
        return;
      }
      reading = true;
      dirty = false;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]);
        const item = await api.threadItem(threadId, turnId, itemId, signal);
        if (!controller.signal.aborted) setResult({ item });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ error: readableError(error) });
      } finally {
        if (!controller.signal.aborted)
          timer = window.setTimeout(() => {
            reading = false;
            if (dirty) void read();
          }, 250);
      }
    }
    refresh.current = () => void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [threadId, turnId, itemId]);
  useEffect(() => refresh.current?.(), [threadId, turnId, itemId, revision, attempt]);

  if (result?.item) return <ActivityBody turnId={turnId} item={result.item} streaming={false} />;
  return (
    <div className="activity-body">
      {result?.error ? (
        <>
          <p className="inline-error" role="alert">
            {result.error}
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setResult(undefined);
              setAttempt((count) => count + 1);
            }}
          >
            {t('conversation:retry_loading')}
          </Button>
        </>
      ) : (
        <p role="status">{t('common:loading_2')}</p>
      )}
    </div>
  );
}

function ActivityBody({
  item,
  streaming,
  turnId,
}: {
  item: ItemView;
  streaming: boolean;
  turnId: string;
}) {
  const openDiff = useDiffPreview();
  const duration = formatTurnDuration(item.durationMs);
  return (
    <div className="activity-body">
      {(item.exitCode !== undefined || duration) && (
        <div className="activity-metrics">
          {item.exitCode !== undefined && (
            <span className={item.exitCode ? 'inline-error' : undefined}>
              {t('shell:exit_code', { v0: item.exitCode })}
            </span>
          )}
          {duration && <span>{t('conversation:took', { v0: duration })}</span>}
        </div>
      )}
      {item.cwd && <p className="mono subtle">{item.cwd}</p>}
      {item.command && (
        <pre className="command">
          <code>$ {item.command}</code>
        </pre>
      )}
      {item.text && <TextContent text={item.text} streaming={streaming} />}
      {item.output !== undefined &&
        (item.type === 'commandExecution' ? (
          <div className="command-output">
            <CommandOutputCopyButton output={item.output} truncated={item.truncated} />
            <pre className="tool-output" tabIndex={0}>
              <code>{item.output || t('conversation:no_output_yet')}</code>
            </pre>
          </div>
        ) : (
          <pre className="tool-output">
            <code>{item.output || t('conversation:no_output_yet')}</code>
          </pre>
        ))}
      {item.truncated && (
        <p className="truncation">
          <Icon name="alert" size={14} />
          {t('conversation:output_exceeds_the_display_limit_and_has_been')}
        </p>
      )}
      {(item.changePaths ?? item.changes?.map((change) => change.path))?.map((path, index) => (
        <FilePath path={path} key={`${path}:${index}`}>
          <Button
            className="file-change-link"
            variant="ghost"
            onClick={() =>
              openDiff({
                id: item.id,
                scope: message('conversation:file_changes_from_this_tool'),
                source: 'item',
                selectedPath: path,
                deferredTurnId: item.changePaths ? turnId : undefined,
              })
            }
          >
            <Icon name="code" size={15} />
            <code>{path}</code>
            <span>{t('conversation:view_changes')}</span>
            <Icon name="chevron" size={14} />
          </Button>
        </FilePath>
      ))}
      {item.error && !item.exitCode && <p className="inline-error">{displayMessage(item.error)}</p>}
      {item.details !== undefined && (
        <details className="raw-details">
          <summary>{t('conversation:activity_details')}</summary>
          <pre>{JSON.stringify(item.details, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}

function Item({
  item,
  threadId,
  turnId,
  questionControls,
  replies,
  agentMessageTitle,
  streaming = false,
}: {
  item: SubmittedItem;
  threadId: string;
  turnId: string;
  questionControls?: AsyncQuestionControls;
  replies?: AsyncQuestionReply[];
  agentMessageTitle?: string;
  streaming?: boolean;
}) {
  if (item.type === 'contextCompaction') {
    return item.status === 'inProgress' ? null : <ContextCompaction item={item} />;
  }
  if (item.agentNotification) return <AgentNotificationCard notice={item.agentNotification} />;
  if (item.sessionMessage) return <AgentSessionMessage item={item} peerTitle={agentMessageTitle} />;
  if (item.type === 'userMessage')
    return <UserMessage turnId={turnId} item={item} status={item.submissionStatus} />;
  if (item.type === 'autoApprovalReview' && item.autoReview) {
    return <AutoReviewCard review={item.autoReview} />;
  }
  if (item.type === 'agentMessage' || item.type === 'exitedReviewMode') {
    return (
      <article
        className="message assistant-message"
        data-reply-id={item.id}
        aria-label={t('conversation:codex_reply')}
      >
        <div className="message-content">
          {item.type === 'agentMessage' && item.questions?.length ? (
            <AsyncQuestionCard
              itemId={item.id}
              turnId={turnId}
              review={
                questionControls?.review?.sourceTurnId === turnId &&
                questionControls.review.itemId === item.id
                  ? questionControls.review
                  : undefined
              }
              activeTurnId={questionControls?.activeTurnId}
              latestTurnId={questionControls?.latestTurnId}
              questions={item.questions}
              replies={replies}
              tracking={questionControls?.tracking}
              skips={questionControls?.skips}
              onDismiss={questionControls?.onDismiss}
              disabled={questionControls?.disabled ?? true}
              onReply={questionControls?.onReply ?? (async () => false)}
            />
          ) : (
            <ReplyText
              key={currentLocale()}
              text={item.text ?? ''}
              streaming={streaming}
              assistantMessage={item.type === 'agentMessage'}
            />
          )}
          {item.error && <p className="inline-error">{displayMessage(item.error)}</p>}
        </div>
      </article>
    );
  }
  return <Activity item={item} streaming={streaming} threadId={threadId} turnId={turnId} />;
}

function CodexReconnectNotice({ turn, offline }: { turn: TurnView; offline: boolean }) {
  if (!turn.reconnect || isCapacityTurnError(turn)) return null;
  const retrying = turn.reconnect.status === 'retrying';
  const attempt = retrying ? upstreamRetryAttempt(turn.reconnect.message) : undefined;
  return (
    <div
      className={`codex-reconnect codex-reconnect-${turn.reconnect.status}`}
      data-testid="codex-reconnect-status"
      data-state={turn.reconnect.status}
      role={retrying ? 'status' : 'alert'}
      aria-label={t('conversation:codex_connection_status')}
    >
      <Icon name={retrying ? 'refresh' : 'alert'} size={18} />
      <div className="codex-reconnect-content">
        <strong>
          {offline && t('common:last_known')}
          {retrying ? t('conversation:reconnecting') : t('conversation:codex_reconnection_failed')}
          {attempt && (
            <span className="codex-retry-attempt">{t('conversation:retry_attempt', attempt)}</span>
          )}
        </strong>
        <p>
          {retrying
            ? t('conversation:reconnecting_to_the_model_service_codex_will_retry')
            : isActive(turn.status)
              ? t('conversation:codex_stopped_retrying_check_the_server_network_and')
              : t('conversation:codex_stopped_retrying_check_the_server_network_and_2')}
        </p>
        <details>
          <summary>{t('conversation:connection_details')}</summary>
          <p className="codex-reconnect-message">{displayMessage(turn.reconnect.message)}</p>
          {turn.reconnect.errorDetails && (
            <p className="codex-reconnect-message">{turn.reconnect.errorDetails}</p>
          )}
        </details>
      </div>
    </div>
  );
}

function TurnErrorNotice({ turn, offline }: { turn: TurnView; offline: boolean }) {
  if (isCapacityTurnError(turn)) {
    const retrying = turn.reconnect?.status === 'retrying';
    const attempt = retrying ? upstreamRetryAttempt(turn.reconnect!.message) : undefined;
    const details = [
      turn.reconnect?.message ?? turn.error,
      turn.reconnect?.errorDetails ?? turn.errorDetails,
    ]
      .filter((value): value is string => Boolean(value))
      .join('\n');
    return (
      <ModelCapacityNotice
        offline={offline}
        retrying={retrying}
        state={turn.reconnect?.status ?? 'failed'}
        details={details}
        progress={
          retrying
            ? attempt
              ? t('conversation:retry_progress', attempt)
              : t('conversation:retrying_short')
            : t('conversation:retry_stopped_short')
        }
      />
    );
  }
  return turn.error &&
    turn.reconnect?.status !== 'failed' &&
    !turn.items.some((item) => item.type === 'contextCompaction' && item.error === turn.error) ? (
    <div className="error-banner">{displayMessage(turn.error)}</div>
  ) : null;
}

interface ConversationProps {
  knownPeers?: Pick<ThreadView, 'id' | 'title'>[];
  thread?: ThreadView;
  locatedQuestion?: QuestionLocation;
  offline: boolean;
  retryControls?: CapacityRetryControls;
  failedMessages?: FailureControls;
  history?: {
    cached?: boolean;
    cacheExhausted?: boolean;
    onLoadCachedOlder?: () => void;
    syncError?: string;
    loading: boolean;
    error?: string;
    onLoadOlder: () => void;
    opening: boolean;
    openingError?: string;
    waitingForNetwork?: boolean;
    onRetryOpen: () => void;
  };
  emptyState?: React.ReactNode;
  questionControls?: AsyncQuestionControls;
  readingEnabled?: boolean;
  onReadCompleted?: (threadId: string, turnId: string) => void;
}

export function Conversation(props: ConversationProps) {
  const positions = useRef(new Map<string, ReadingPosition>());
  // A thread change releases image requests, sticky prompts and modal focus state.
  return (
    <ImagePreviewProvider key={props.thread?.id ?? 'empty'} threadId={props.thread?.id}>
      <FailedMessages.Provider value={props.failedMessages}>
        <ConversationContent {...props} readingPositions={positions.current} />
      </FailedMessages.Provider>
    </ImagePreviewProvider>
  );
}

function ConversationContent({
  knownPeers,
  thread,
  failedMessages,
  locatedQuestion,
  offline,
  retryControls,
  history,
  emptyState,
  readingEnabled = true,
  onReadCompleted,
  questionControls,
  readingPositions,
}: ConversationProps & { readingPositions: Map<string, ReadingPosition> }) {
  const openDiff = useDiffPreview();
  const containerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [savedPosition] = useState(() => thread && readingPositions.get(thread.id));
  const stickToBottom = useRef(!savedPosition);
  const [showBottom, setShowBottom] = useState(Boolean(savedPosition));
  const lastReadCompletion = useRef<{ threadId: string; turnId: string } | undefined>(undefined);
  const anchor = useRef(savedPosition);
  const restoringPosition = useRef(Boolean(savedPosition));
  const lastScrollTop = useRef(0);
  const scrollingUp = useRef(false);
  const userScrolled = useRef(false);
  const { turns, unbound } = thread
    ? submittedConversation(thread)
    : {
        turns: [],
        unbound:
          failedMessages?.messages.map((message) => ({
            ...message.item,
            submissionStatus: message.status,
          })) ?? [],
      };
  // Keep local starts between native turns without manufacturing history or
  // changing the numbering, controls or identity of a real turn.
  const anchored = new Map<string | null, typeof unbound>();
  for (const item of unbound) {
    const anchor = failedMessages?.local?.(item.clientId ?? '')?.afterTurnId;
    const key =
      anchor === null
        ? null
        : anchor && turns.some((turn) => turn.id === anchor)
          ? anchor
          : (turns.at(-1)?.id ?? null);
    const group = anchored.get(key) ?? [];
    group.push(item);
    anchored.set(key, group);
  }
  const submissionsAfter = (id: string | null) =>
    anchored
      .get(id)
      ?.map((item) => (
        <Item key={item.clientId ?? item.id} item={item} threadId={thread?.id ?? ''} turnId="" />
      ));
  const located = locatedQuestion?.turn;
  const detached =
    located && thread?.id === located.threadId && !turns.some((turn) => turn.id === located.id)
      ? located
      : undefined;
  const displayTurns = detached ? [detached, ...turns] : turns;
  const fetchedTitles = useAgentMessageTitles(displayTurns, offline);
  const agentMessageTitles = useMemo(() => {
    // A rename in the live sidebar supersedes a previously fetched title.
    const titles = new Map(fetchedTitles);
    for (const peer of knownPeers ?? []) if (peer.title?.trim()) titles.set(peer.id, peer.title);
    return titles;
  }, [fetchedTitles, knownPeers]);
  const turnOffset = Math.max(
    0,
    (thread?.pendingQuestions?.turnCount ?? turns.length) - turns.length,
  );
  const turnNumber = (id: string, index: number) =>
    (id === located?.id ? locatedQuestion?.turnNumber : undefined) ??
    turnOffset + index + (detached ? 0 : 1);
  const latestTurn = thread?.turns.at(-1);
  const questionReplies = indexQuestionReplies(thread?.turns ?? []);
  for (const reply of locatedQuestion?.replies ?? []) {
    const previous = questionReplies.get(reply.questionItemId) ?? [];
    questionReplies.set(reply.questionItemId, [...previous, reply]);
  }
  const locale = currentLocale();
  const maintainPosition = useCallback(() => {
    const box = containerRef.current;
    const focused = document.activeElement;
    // Notification navigation owns the focused card; a later stream update must not jump past it.
    if (
      focused instanceof HTMLElement &&
      box?.contains(focused) &&
      focused.closest('[data-attention-id]')
    ) {
      stickToBottom.current = false;
      anchor.current = undefined;
    }
    if (stickToBottom.current) scrollToConversationEnd(box, endRef.current);
    else if (box && anchor.current) {
      const position = anchor.current;
      const destination = readingTarget(box, position);
      if (destination) {
        const { target, offset } = destination;
        restoringPosition.current = false;
        const align = () => {
          box.scrollTop +=
            target.getBoundingClientRect().top - box.getBoundingClientRect().top - offset;
        };
        align();
        // An older page can mount previews above the anchor. Re-align after their layout
        // effects apply the measured heights, while this turn still owns the reading position.
        queueMicrotask(() => {
          if (stickToBottom.current || anchor.current !== position || !target.isConnected) return;
          align();
          lastScrollTop.current = box.scrollTop;
        });
      }
    }
    if (box) {
      lastScrollTop.current = box.scrollTop;
      if (
        !userScrolled.current &&
        focused instanceof HTMLElement &&
        focused.hasAttribute('data-notification-id')
      )
        setShowBottom(
          !!endRef.current &&
            endRef.current.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom + 1,
        );
    }
  }, []);
  useLayoutEffect(maintainPosition, [maintainPosition, thread, locale, agentMessageTitles]);
  useEffect(() => {
    const box = containerRef.current;
    if (!box) return;
    const resize = new ResizeObserver(maintainPosition);
    resize.observe(box);
    return () => resize.disconnect();
  }, [maintainPosition]);
  useEffect(() => {
    if (!restoringPosition.current || !thread || history?.loading) return;
    if (history?.error) return;
    if (thread.history?.olderCursor) history?.onLoadOlder();
    else {
      restoringPosition.current = false;
      stickToBottom.current = true;
      setShowBottom(false);
      maintainPosition();
    }
  }, [thread, history, maintainPosition]);
  const updateScrollPosition = useCallback(() => {
    const box = containerRef.current;
    if (!box || restoringPosition.current) return;
    scrollingUp.current = userScrolled.current && box.scrollTop < lastScrollTop.current;
    lastScrollTop.current = box.scrollTop;
    anchor.current = readingPosition(box);
    if (
      scrollingUp.current &&
      box.scrollTop < Math.max(600, box.clientHeight * 1.5) &&
      !history?.error
    )
      history?.onLoadOlder();
    // The end sentinel sits just above the bottom padding. Even a small deliberate
    // scroll away from it should pause following streamed output.
    const end = endRef.current;
    // A focused notification can be at the end now, then receive more streamed content.
    const readingNotice =
      !userScrolled.current && document.activeElement?.hasAttribute('data-notification-id');
    const atEnd =
      !!end && end.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1;
    stickToBottom.current = !readingNotice && atEnd;
    setShowBottom(!atEnd);
    if (thread) {
      readingPositions.delete(thread.id);
      if (!stickToBottom.current && anchor.current) {
        readingPositions.set(thread.id, anchor.current);
        if (readingPositions.size > 50)
          readingPositions.delete(readingPositions.keys().next().value!);
      }
    }
  }, [history, thread, readingPositions]);
  function startReading() {
    restoringPosition.current = false;
    userScrolled.current = true;
  }

  useEffect(() => {
    const box = containerRef.current;
    if (
      box &&
      scrollingUp.current &&
      box.scrollTop < Math.max(600, box.clientHeight * 1.5) &&
      !history?.loading &&
      !history?.error
    )
      history?.onLoadOlder();
  }, [thread, history]);
  const detailResized = useEffectEvent(updateScrollPosition);
  useEffect(() => {
    const box = containerRef.current;
    if (!box) return;
    // Opening a disclosure can precede its actual contents by a network round trip.
    // Keep the reader at the header when the output makes the card taller.
    const resize = new ResizeObserver((entries) => {
      for (const entry of entries) if (!entry.target.isConnected) resize.unobserve(entry.target);
      detailResized();
    });
    const onToggle = (event: Event) => {
      const card = event.target;
      if (!(card instanceof HTMLDetailsElement) || !card.classList.contains('collapsible-activity'))
        return;
      if (card.open && card.classList.contains('activity')) resize.observe(card);
      else resize.unobserve(card);
      detailResized();
    };
    box.addEventListener('toggle', onToggle, true);
    return () => {
      resize.disconnect();
      box.removeEventListener('toggle', onToggle, true);
    };
  }, [thread?.id]);
  useEffect(() => {
    const box = containerRef.current;
    const end = endRef.current;
    const threadId = thread?.id;
    const turnId = latestTurn?.id;
    if (
      !readingEnabled ||
      !onReadCompleted ||
      !box ||
      !end ||
      !threadId ||
      !turnId ||
      latestTurn.status !== 'completed'
    )
      return;

    const reportRead = () => {
      if (
        document.visibilityState !== 'visible' ||
        !document.hasFocus() ||
        document.querySelector('dialog[open]') ||
        restoringPosition.current ||
        box.clientHeight === 0
      )
        return;
      const bounds = box.getBoundingClientRect();
      const ending = end.getBoundingClientRect();
      const visibleTop = Math.max(0, bounds.top + box.clientTop);
      const visibleBottom = Math.min(
        window.innerHeight,
        bounds.top + box.clientTop + box.clientHeight,
      );
      // The zero-height sentinel follows the last turn. Scrolling through older history
      // must not acknowledge a completion that remains below the visible conversation.
      if (visibleBottom <= visibleTop || ending.top < visibleTop || ending.bottom > visibleBottom)
        return;
      const previous = lastReadCompletion.current;
      if (previous?.threadId === threadId && previous.turnId === turnId) return;
      lastReadCompletion.current = { threadId, turnId };
      onReadCompleted(threadId, turnId);
    };

    const observer = new IntersectionObserver(reportRead, { root: box });
    observer.observe(end);
    box.addEventListener('scroll', reportRead);
    window.addEventListener('focus', reportRead);
    document.addEventListener('focusin', reportRead);
    document.addEventListener('close', reportRead, true);
    document.addEventListener('visibilitychange', reportRead);
    reportRead();
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', reportRead);
      window.removeEventListener('focus', reportRead);
      document.removeEventListener('focusin', reportRead);
      document.removeEventListener('close', reportRead, true);
      document.removeEventListener('visibilitychange', reportRead);
    };
  }, [thread?.id, latestTurn?.id, latestTurn?.status, readingEnabled, onReadCompleted]);
  return (
    <div className="conversation-area">
      {history?.cached && (
        <div className="history-cache-notice" role="status">
          <span>
            {history.waitingForNetwork
              ? t('conversation:reading_cache')
              : history.syncError || history.error
                ? t('conversation:showing_local_cache_sync_failed_some_history_may')
                : t('conversation:showing_local_cache_checking_latest_messages_and_task')}
          </span>
          {!history.waitingForNetwork && history.syncError && (
            <Button variant="ghost" size="sm" onClick={history.onRetryOpen}>
              {t('conversation:resynchronize')}
            </Button>
          )}
        </div>
      )}
      {latestTurn?.reconnect && !isCapacityTurnError(latestTurn) && !thread?.capacityRetry && (
        <div className="codex-reconnect-pinned">
          <CodexReconnectNotice turn={latestTurn} offline={offline} />
        </div>
      )}
      <div className="conversation-viewport">
        <StickyPrompt
          thread={thread ? { ...thread, turns: displayTurns } : undefined}
          onJump={() => {
            stickToBottom.current = false;
          }}
        />
        <div
          className="conversation-scroll"
          ref={containerRef}
          onScroll={updateScrollPosition}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('.user-message-toggle'))
              updateScrollPosition();
          }}
          onFocusCapture={(event) => {
            if (
              !(event.target instanceof HTMLElement) ||
              !(
                event.target.matches('[data-turn-id], [data-reply-id]') ||
                event.target.closest('[data-question-id], [data-prompt-id], [data-notification-id]')
              )
            )
              return;
            if (event.target.tabIndex !== -1) return;
            stickToBottom.current = false;
            restoringPosition.current = false;
            scrollingUp.current = false;
            userScrolled.current = false;
            anchor.current = undefined;
          }}
          onWheel={startReading}
          onTouchStart={startReading}
          onPointerDown={startReading}
          onKeyDown={(event) => {
            if (
              ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
            )
              startReading();
          }}
          tabIndex={0}
          aria-label={t('conversation:session_messages')}
        >
          <div className="conversation-content">
            {(thread?.history?.olderCursor || history?.error) && (
              <div
                className="history-pagination"
                role="status"
                aria-live="polite"
                aria-busy={history?.loading}
              >
                {history?.error && (
                  <span className="history-page-error">{displayMessage(history.error)}</span>
                )}
                <Button
                  variant={history?.error ? 'secondary' : 'ghost'}
                  size="sm"
                  disabled={history?.loading}
                  onClick={() => history?.onLoadOlder()}
                >
                  {history?.loading ? (
                    t('conversation:loading_earlier_messages')
                  ) : history?.error ? (
                    <>
                      <Icon name="refresh" size={15} />
                      {t('conversation:retry_loading')}
                    </>
                  ) : (
                    t('conversation:load_earlier_messages')
                  )}
                </Button>
                {history?.error && history.cached && thread?.history?.olderCursor && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={history.loading || history.cacheExhausted}
                    onClick={history.onLoadCachedOlder}
                  >
                    {history.cacheExhausted
                      ? t('conversation:no_local_cache_here_yet')
                      : t('conversation:continue_reading_local_history')}
                  </Button>
                )}
              </div>
            )}
            {thread?.historyTruncated && (
              <p className="truncation">
                <Icon name="alert" size={14} />
                {t('conversation:some_older_history_is_omitted_from_this_live')}
              </p>
            )}
            {submissionsAfter(null)}
            {history?.opening && !thread?.turns.length ? (
              <div className="history-opening" role={history.openingError ? 'alert' : 'status'}>
                {history.openingError ? (
                  <>
                    <div className="history-opening-title">
                      <Icon name="alert" size={20} />
                      {t('errors:failed_to_load_session_details')}
                    </div>
                    <p>{displayMessage(history.openingError)}</p>
                    <Button variant="secondary" onClick={history.onRetryOpen}>
                      <Icon name="refresh" size={16} />
                      {t('conversation:retry_reading')}
                    </Button>
                  </>
                ) : (
                  <>
                    {!history.waitingForNetwork && <p>{t('common:loading_session')}</p>}
                    <div className="history-skeleton" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                  </>
                )}
              </div>
            ) : !thread?.turns.length && !unbound.length ? (
              emptyState
            ) : (
              displayTurns.flatMap((turn, index) => [
                <section
                  className="turn"
                  key={turn.id}
                  data-turn-id={turn.id}
                  aria-label={t('conversation:turn', { v0: turnNumber(turn.id, index) })}
                >
                  <div className="turn-heading">
                    <span>{t('conversation:turn', { v0: turnNumber(turn.id, index) })}</span>
                    <Status status={turn.status} offline={offline} />
                  </div>
                  {turn.id !== latestTurn?.id &&
                    turn.reconnect?.status === 'failed' &&
                    !isCapacityTurnError(turn) && (
                      <CodexReconnectNotice turn={turn} offline={offline} />
                    )}
                  {groupConversationItems(turn.items).map((group) =>
                    group.kind === 'message' ? (
                      <Item
                        key={group.key}
                        item={group.item}
                        agentMessageTitle={
                          group.item.sessionMessage
                            ? agentMessageTitles.get(
                                sessionMessagePeerId(group.item.sessionMessage),
                              )
                            : undefined
                        }
                        threadId={turn.threadId}
                        turnId={turn.id}
                        streaming={isActive(turn.status)}
                        questionControls={
                          canTrackQuestions(turn.status) ? questionControls : undefined
                        }
                        replies={[
                          ...(questionReplies.get(group.item.id) ?? []),
                          ...(group.item.questions ?? []).flatMap(
                            (_, index) =>
                              questionReplies.get(asyncQuestionId(group.item.id, index)) ?? [],
                          ),
                        ]}
                      />
                    ) : (
                      <ActivityGroup key={group.key} items={group.items}>
                        {group.items.map((item) => (
                          <Item
                            key={item.id}
                            item={item}
                            threadId={turn.threadId}
                            turnId={turn.id}
                            streaming={isActive(turn.status)}
                          />
                        ))}
                      </ActivityGroup>
                    ),
                  )}
                  {thread?.actions
                    .filter(
                      (action) =>
                        action.kind === 'questions' &&
                        (action.status === 'responded' || action.status === 'expired') &&
                        action.turnId === turn.id,
                    )
                    .map((action) => (
                      <ActionCard
                        key={action.actionId}
                        action={action}
                        disabled
                        onResolve={() => {}}
                      />
                    ))}
                  {(turn.diffDeferred ||
                    turn.diff !== undefined ||
                    turn.items.some(
                      (item) => item.changePaths?.length || item.changes?.length,
                    )) && (
                    <Button
                      className="turn-diff"
                      variant="ghost"
                      onClick={() =>
                        openDiff({
                          id: turn.id,
                          scope: message('conversation:turn_changes', {
                            v0: turnNumber(turn.id, index),
                          }),
                          source: 'turn',
                          deferredTurnId:
                            turn.diffDeferred || turn.items.some((item) => item.changePaths?.length)
                              ? turn.id
                              : undefined,
                        })
                      }
                    >
                      <Icon name="code" size={17} />
                      <span>
                        {t('conversation:changes_in_this_turn')}
                        <small className="sr-only">
                          {t('conversation:view_file_and_line_changes')}
                        </small>
                      </span>
                      <Icon name="chevron" size={16} />
                    </Button>
                  )}
                  {turn.id === latestTurn?.id &&
                  thread &&
                  (thread.capacityRetry ||
                    (latestTurn.status === 'failed' &&
                      isModelCapacityError(latestTurn.error ?? '', latestTurn.errorCode))) ? (
                    <CapacityRetryNotice
                      thread={thread}
                      offline={offline}
                      controls={retryControls}
                    />
                  ) : (
                    <TurnErrorNotice turn={turn} offline={offline} />
                  )}

                  <TurnCompletion turn={turn} />
                  {turn === detached && (
                    <p className="located-question-gap">{t('workspace:question_history_gap')}</p>
                  )}
                </section>,
                submissionsAfter(turn.id),
              ])
            )}
            <div ref={endRef} />
          </div>
        </div>
        {showBottom && (
          <Button
            className="back-to-bottom"
            variant="secondary"
            size="sm"
            onClick={() => {
              stickToBottom.current = true;
              if (thread) readingPositions.delete(thread.id);
              containerRef.current?.focus({ preventScroll: true });
              setShowBottom(false);
              // Complete the jump before scroll events or streamed updates can save
              // a halfway position as the reader's anchor and interrupt the motion.
              scrollToConversationEnd(containerRef.current, endRef.current);
            }}
          >
            <Icon name="down" size={15} />
            {t('conversation:back_to_latest')}
          </Button>
        )}
      </div>
    </div>
  );
}
