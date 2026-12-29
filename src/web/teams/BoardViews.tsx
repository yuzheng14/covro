import { useId, useState, Fragment } from 'react';
import {
  ClipboardCheck,
  ChevronDown,
  ChevronRight,
  CirclePause,
  Files,
  ListTree,
  MessageCircleQuestion,
  SlidersHorizontal,
} from 'lucide-react';
import { isUserWaiting, type TeamTask, type TeamFinalResult } from '../../shared/teams';
import { t } from '../i18n';
import { Button } from '../components/ui/button';
import { label, memberName, type TeamBoardProps } from './board';
import type { TeamCounts, TeamNode, TeamPreview, TeamResultPreview } from '../../shared/team-pages';
import { resultCard, usePage, PageEnd } from './pages';
import { TaskRow, TaskState, type useTaskTree } from './TaskTree';
import { ProgressLog } from './ProgressLog';
import { Source } from './TaskDecision';
import { ResultList } from './ResultDetails';
import './board-views.css';

type Navigation = ReturnType<typeof useTaskTree>;

function Locate({ task, nav }: { task: Pick<TeamTask, 'id' | 'title'>; nav: Navigation }) {
  const name = label('locateTree', { title: task.title });
  return (
    <button
      type="button"
      className="tv-locate"
      title={name}
      aria-label={name}
      onClick={() => nav.showTree(task.id)}
    >
      <ListTree size={17} aria-hidden />
    </button>
  );
}

function issueText({ task, issue, missingTitle }: TeamPreview) {
  const edge = task.unmetDependencies?.[0];
  if ((issue === 'dependencies' || issue === 'needsReview') && edge)
    return [missingTitle, t('teamFollowups:' + edge.milestone)].filter(Boolean).join(' · ');
  if (issue === 'blocked' && task.waiting?.kind === 'other')
    return [task.waiting.target, task.waiting.reason].join(' · ');
  return label(issue!);
}

type OverviewProps = TeamBoardProps & {
  nav: Navigation;
  answer: (task: TeamTask) => void;
  showClosed: boolean;
};
export function Overview(props: OverviewProps) {
  const roots = usePage('branch', { filter: 'overview' });
  const closed = usePage('branch', { filter: 'closed' }, props.showClosed);
  return (
    <div className="tb-forest tv-overview" data-home>
      {roots.data?.items.map((node) => (
        <Root key={node.task.id} node={node} {...props} />
      ))}
      <PageEnd page={roots} />
      {props.showClosed &&
        closed.data?.items.map((node) => <Root key={node.task.id} node={node} {...props} />)}
      <PageEnd page={closed} />
    </div>
  );
}
function Root({ node, nav, answer, ...props }: OverviewProps & { node: TeamNode }) {
  const { team, onOpenSource } = props;
  const { task, counts } = node;
  const rootTaskId = task.id;
  const delivery = task.finalResult ?? node.latest;
  const highlighted = node.question?.task.id === task.id || node.blocker?.task.id === task.id;
  const id = useId();
  const [showIssues, setShowIssues] = useState(false);
  const moreIssues = counts.blockers > 1;
  if (!moreIssues && showIssues) setShowIssues(false);
  const questionsPage = usePage('flat', { filter: 'questions', rootTaskId }, counts.questions > 1);
  const issues = usePage('flat', { filter: 'blockers', rootTaskId }, showIssues && moreIssues);
  const progress =
    node.childCount && counts.done && !['done', 'cancelled'].includes(task.status)
      ? label('leafProgress', { done: counts.done, total: counts.total })
      : undefined;
  return (
    <TaskRow
      row={{ ...node, depth: 0 }}
      locate={nav.locate}
      register={nav.register}
      progress={progress}
      highlighted={highlighted}
      deferred={!!task.deferredUntil && !node.issue}
    >
      <ResultList {...props}>
        {(open) => {
          function result(preview: TeamResultPreview | TeamFinalResult) {
            const own = 'resultId' in preview;
            const row = own ? preview : resultCard(preview);
            const designated = own || !!preview.finalVersion;
            const version = own ? preview.version : (preview.finalVersion ?? preview.version);
            const title = own ? preview.title : (preview.finalTitle ?? preview.title);
            const target = own
              ? task
              : { id: preview.taskId, title: preview.path?.at(-1)?.title ?? preview.title };
            return (
              <div className="tv-line tv-delivery">
                <div className="tb-results">
                  <button
                    type="button"
                    data-result-id={own ? preview.resultId : preview.id}
                    data-result-version={version}
                    onClick={() => open(row, version)}
                  >
                    <span className="tv-kind">
                      <Files size={16} aria-hidden />
                      {label(designated ? 'finalResult' : 'latestResult')}
                    </span>
                    <span className="tv-copy">
                      <strong>{title}</strong>
                    </span>
                    <span className="tv-version">
                      v{version}
                      <ChevronRight size={16} aria-hidden />
                    </span>
                  </button>
                </div>
                <Locate task={target} nav={nav} />
              </div>
            );
          }
          function blocker(preview: TeamPreview) {
            const { task, issue: reason } = preview;
            const internal = reason === 'awaitLeader';
            const id = internal ? team.leaderThreadId : task.assigneeThreadId;
            const owner = memberName(team, id);
            const tracking = team.members.some((m) => m.threadId === id && m.available)
              ? label('tracking', { name: owner })
              : owner;
            return (
              <div className="tv-line tv-blocker" key={task.id}>
                <button type="button" onClick={() => nav.locate(task.id)}>
                  <span className="tv-kind">
                    <CirclePause size={16} aria-hidden />
                    {label(reason === 'blocked' ? 'blocked' : 'waitingTasks')}
                  </span>
                  <span className="tv-copy">
                    <strong>{issueText(preview)}</strong>
                    <small>
                      {[
                        task.id !== rootTaskId && task.title,
                        reason !== 'unavailable' && id && tracking,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </button>
                <Locate task={task} nav={nav} />
              </div>
            );
          }

          function question({ task }: TeamPreview) {
            if (task.status !== 'blocked' || !isUserWaiting(task.waiting) || task.decisionPending)
              return null;
            const acceptance = task.waiting?.requestType === 'acceptance';
            return (
              <section className="tv-line tb-questions tf-question" key={task.id}>
                <span className="tv-kind">
                  {acceptance ? (
                    <ClipboardCheck size={16} aria-hidden />
                  ) : (
                    <MessageCircleQuestion size={16} aria-hidden />
                  )}
                  {label(acceptance ? 'acceptanceReview' : 'questions')}
                </span>
                <div className="tv-copy">
                  <Source
                    team={team}
                    source={task.waiting?.source ?? task.source}
                    kind={task.waiting?.source ? 'question' : undefined}
                    onOpenSource={onOpenSource}
                    preview={task}
                    hideTitle={task.id === rootTaskId}
                  />
                </div>
                <Button
                  className="ui-button"
                  variant="secondary"
                  size="sm"
                  onClick={() => answer(task)}
                >
                  {acceptance ? label('giveFeedback') : t('teamFollowups:answer')}
                </Button>
                <Locate task={task} nav={nav} />
              </section>
            );
          }
          return (
            <>
              {node.question && question(node.question)}
              {questionsPage.enabled &&
                questionsPage.data?.items
                  .filter((n) => n.task.id !== node.question?.task.id)
                  .map(question)}
              <PageEnd page={questionsPage} />
              {node.blocker && blocker(node.blocker)}
              {moreIssues && (
                <div className="tv-seen">
                  <button
                    type="button"
                    data-issues
                    aria-expanded={showIssues}
                    aria-controls={id}
                    onClick={() => setShowIssues(!showIssues)}
                  >
                    {label('moreIssues')}
                    <span>{counts.blockers - 1}</span>
                    <ChevronDown size={14} aria-hidden />
                  </button>
                  <div hidden={!showIssues} id={id}>
                    {showIssues &&
                      issues.data?.items
                        .filter((n) => n.task.id !== node.blocker?.task.id)
                        .map(blocker)}
                    <PageEnd page={issues} />
                  </div>
                </div>
              )}
              {delivery && result(delivery)}
              <ProgressLog node={node} />
              {task.status === 'done' && !delivery && (
                <span className="tv-empty">{label('noResult')}</span>
              )}
            </>
          );
        }}
      </ResultList>
    </TaskRow>
  );
}

export function FullTree({ nav }: { nav: Navigation }) {
  return (
    <>
      <div className="tv-tools">
        <button type="button" onClick={nav.filter} aria-pressed={nav.onlyIssues}>
          <SlidersHorizontal size={15} aria-hidden />
          {label('onlyIssues')}
        </button>
        <button type="button" onClick={() => nav.setAll(nav.expandAll)}>
          {label(nav.expandAll ? 'expandAll' : 'collapseAll')}
        </button>
      </div>
      <PageEnd page={nav.path} />
      {nav.onlyIssues && !nav.counts.issues ? (
        <p role="status" className="tb-empty">
          {label('noIssues')}
        </p>
      ) : (
        <div className="tb-forest tv-tree">
          <Branch nav={nav} depth={0} />
        </div>
      )}
    </>
  );
}

function Branch({ nav, parent, depth }: { nav: Navigation; parent?: TeamTask; depth: number }) {
  const page = usePage('branch', {
    parentTaskId: parent?.id,
    filter: nav.onlyIssues ? 'issues' : 'all',
  });
  const items = page.data?.items ?? [];
  // A cross-page jump pins just its ancestor chain until normal paging reaches it.
  const pin = nav.nodes[depth];
  const rows =
    pin &&
    pin.task.parentTaskId === parent?.id &&
    (!nav.onlyIssues || pin.counts.issues) &&
    !items.some((n) => n.task.id === pin.task.id)
      ? [...items, pin]
      : items;
  return (
    <>
      {!depth && page.data && !rows.length && (
        <p role="status" className="tb-empty">
          {label('noIssues')}
        </p>
      )}
      {rows.map((node) => {
        const { task, issue: reason } = node;
        const branch = (nav.onlyIssues ? node.issueChildCount : node.childCount) > 0;
        const closed = !nav.expanded(node);
        const Arrow = closed ? ChevronRight : ChevronDown;
        const descendants = node.counts.issues - Number(!!reason);
        const special = reason && !['blocked', 'questions', 'awaitLeader'].includes(reason);
        return (
          <Fragment key={task.id}>
            <div
              className="tv-node"
              key={task.id}
              data-branch={branch || undefined}
              data-root={!depth || undefined}
              style={{ '--depth': depth } as React.CSSProperties}
            >
              {branch && (
                <button
                  type="button"
                  className="tv-toggle"
                  aria-expanded={!closed}
                  aria-label={label(closed ? 'expand' : 'collapse', { title: task.title })}
                  onClick={() => nav.toggle(task.id)}
                >
                  <Arrow size={16} aria-hidden />
                </button>
              )}
              <button
                className="tv-task"
                type="button"
                ref={(el) => nav.register(task.id, el)}
                onClick={() => nav.locate(task.id)}
              >
                <span>
                  {depth >= 3 && (
                    <small className="tv-path" data-deep={depth >= 6 || undefined}>
                      … / {parent?.title}
                    </small>
                  )}
                  {task.title}
                </span>
                <span className="tv-status">
                  {closed && branch && descendants > 0 && (
                    <small>{label('issueCount', { count: descendants })}</small>
                  )}
                  {node.unread && <small className="tv-new">{label('newResults')}</small>}
                  {special && <small>{issueText(node)}</small>}
                  {task.deferredUntil && !reason ? (
                    <small>{label('deferDate', { date: task.deferredUntil })}</small>
                  ) : (
                    <TaskState task={task} />
                  )}
                </span>
              </button>
            </div>

            {branch && !closed && <Branch parent={task} depth={depth + 1} nav={nav} />}
          </Fragment>
        );
      })}
      <PageEnd page={page} title={parent?.title} />
    </>
  );
}

// Keep cross-page attention reachable even when every root on page one
// belongs to a different category. These queries never open a result.
export function Attention({ counts, nav }: { counts: TeamCounts; nav: Navigation }) {
  const [filter, select] = useState<'questions' | 'blockers'>();
  const tasks = usePage(
    'flat',
    { filter: filter === 'questions' ? 'questions' : 'blockers' },
    !!filter,
  );
  const rows = tasks.data?.items.map(({ task, path, issue }) => ({
    id: task.id,
    taskId: task.id,
    title: issue === 'awaitLeader' ? label(issue) : (task.waiting?.reason ?? task.title),
    path,
  }));
  return (
    <div className="tb-metrics tv-attention">
      {counts.total > 0 && (
        <span>{label('progress', { done: counts.done, total: counts.total })}</span>
      )}
      {(['questions', 'blockers'] as const).map(
        (key) =>
          counts[key] > 0 && (
            <button
              type="button"
              key={key}
              aria-pressed={key === filter}
              onClick={() => select(key === filter ? undefined : key)}
            >
              {key === 'blockers' ? (
                label('issueCount', { count: counts.blockers })
              ) : (
                <>
                  {label('user')} <b>{counts[key]}</b>
                </>
              )}
            </button>
          ),
      )}
      {filter && (
        <div className="tb-matches">
          {rows?.map((row) => (
            <button key={row.id} type="button" onClick={() => nav.showTree(row.taskId)}>
              <span>{row.path?.map((t) => t.title).join(' / ')}</span>
              <b>{row.title}</b>
              <ListTree size={15} aria-hidden />
            </button>
          ))}
          <PageEnd page={tasks} />
        </div>
      )}
    </div>
  );
}
