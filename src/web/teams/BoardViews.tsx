import { useId, useState, Fragment } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CirclePause,
  Files,
  ListTree,
  MessageCircleQuestion,
  SlidersHorizontal,
} from 'lucide-react';
import type { TeamTask, TeamResult } from '../../shared/teams';
import { t } from '../i18n';
import { Button } from '../components/ui/button';
import { label, memberName, type TeamBoardProps } from './board';
import type { TeamCounts, TeamNode, TeamPreview, TeamResultPreview } from '../../shared/team-pages';
import { resultCard, usePage, PageEnd } from './pages';
import { TaskRow, TaskState, type useTaskTree } from './TaskTree';
import { Source } from './TaskDecision';
import { Results, ResultList } from './ResultDetails';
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
  recent?: { row: TeamResult; rootId: string };
  onRead: (row: TeamResult, rootId: string) => void;
};
export function Overview(props: OverviewProps) {
  const roots = usePage('branch', { filter: 'overview' });
  const closed = usePage('branch', { filter: 'closed' }, props.showClosed);
  const detached = usePage(
    'results',
    { filter: 'unread' },
    !!props.nav.counts.unread && !props.nav.counts.openRoots,
  );
  const missing =
    !!props.recent && !roots.data?.items.some((n) => n.task.id === props.recent?.rootId);
  const pin = usePage('path', { taskId: props.recent?.rootId ?? '' }, missing);
  const items = [...(roots.data?.items ?? [])];
  if (
    missing &&
    pin.data?.nodes[0] &&
    !items.some((n) => n.task.id === pin.data?.nodes[0]?.task.id)
  )
    items.push(pin.data.nodes[0]);
  return (
    <div className="tb-forest tv-overview" data-home>
      {items.map((node) => (
        <Root key={node.task.id} node={node} {...props} />
      ))}
      <PageEnd page={roots} />
      <PageEnd page={pin} />

      {props.showClosed &&
        closed.data?.items
          .filter((n) => !items.some((item) => item.task.id === n.task.id))
          .map((node) => <Root key={node.task.id} node={node} {...props} />)}
      <PageEnd page={closed} />
      {detached.enabled && detached.data && (
        <Results
          {...props}
          team={{ ...props.team, results: detached.data.items.map(resultCard) }}
        />
      )}
      <PageEnd page={detached} />
    </div>
  );
}
function Root({ node, nav, answer, recent, onRead, ...props }: OverviewProps & { node: TeamNode }) {
  const { team, onOpenSource } = props;
  const { task, counts } = node;
  const rootTaskId = task.id;
  const id = useId();
  const [expanded, expand] = useState(new Set<string>());
  const available = new Map([
    ['moreQuestions', counts.questions - 1],
    ['moreIssues', counts.blockers - 1],
    ['moreFresh', counts.unread - 1],
    ['readResults', counts.seen],
  ]);
  const kept = [...expanded].filter((key) => available.get(key)! > 0);
  if (kept.length !== expanded.size) expand(new Set(kept));
  const questionsPage = usePage(
    'flat',
    { filter: 'questions', rootTaskId },
    expanded.has('moreQuestions'),
  );
  const issues = usePage('flat', { filter: 'blockers', rootTaskId }, expanded.has('moreIssues'));
  const fresh = usePage('results', { filter: 'unread', rootTaskId }, expanded.has('moreFresh'));
  const read = usePage('results', { filter: 'seen', rootTaskId }, expanded.has('readResults'));
  const pinned =
    recent?.rootId === task.id && node.fresh?.id !== recent.row.id ? recent.row : undefined;
  const check = usePage('result', { resultId: pinned?.id ?? '' }, !!pinned);
  const seen =
    pinned && check.data?.result.audience === 'user' && check.data.result.version === pinned.version
      ? check.data.result
      : undefined;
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
      deferred={!!task.deferredUntil && !node.issue}
    >
      <ResultList {...props}>
        {(open) => {
          function delivery(preview: TeamResultPreview) {
            const row = resultCard(preview);
            const task = { id: row.taskId, title: preview.path?.at(-1)?.title ?? row.title };
            const unread = row.version > row.readVersion;
            return (
              <div className="tv-line tv-delivery" key={row.id}>
                <div className="tb-results">
                  <button
                    type="button"
                    data-result-id={row.id}
                    onClick={() => {
                      if (unread) onRead(row, rootTaskId);
                      open(row);
                    }}
                  >
                    <span className="tv-kind">
                      <Files size={16} aria-hidden />
                      {label(unread ? 'newResults' : 'forYou')}
                    </span>
                    <span className="tv-copy">
                      <strong>{row.title}</strong>
                    </span>
                    <ChevronRight size={16} aria-hidden />
                  </button>
                </div>
                <Locate task={task} nav={nav} />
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
                      {task.title}
                      {reason !== 'unassigned' && reason !== 'unavailable' && ' · ' + tracking}
                    </small>
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </button>
                <Locate task={task} nav={nav} />
              </div>
            );
          }

          function question({ task }: TeamPreview) {
            return (
              <section className="tv-line tb-questions tf-question" key={task.id}>
                <span className="tv-kind">
                  <MessageCircleQuestion size={16} aria-hidden />
                  {label('questions')}
                </span>
                <div className="tv-copy">
                  <Source
                    team={team}
                    source={task.waiting?.source ?? task.source}
                    kind={task.waiting?.source ? 'question' : undefined}
                    onOpenSource={onOpenSource}
                    preview={task}
                  />
                </div>
                <Button variant="secondary" size="sm" onClick={() => answer(task)}>
                  {t('teamFollowups:answer')}
                </Button>
                <Locate task={task} nav={nav} />
              </section>
            );
          }
          const sections = [
            {
              key: 'moreQuestions',
              count: counts.questions - 1,
              page: questionsPage,
              rows: () =>
                questionsPage.data?.items
                  .filter((n) => n.task.id !== node.question?.task.id)
                  .map(question),
            },
            {
              key: 'moreIssues',
              count: counts.blockers - 1,
              page: issues,
              rows: () =>
                issues.data?.items.filter((n) => n.task.id !== node.blocker?.task.id).map(blocker),
            },
            {
              key: 'moreFresh',
              count: counts.unread - 1,
              page: fresh,
              rows: () => fresh.data?.items.filter((r) => r.id !== node.fresh?.id).map(delivery),
            },
            {
              key: 'readResults',
              count: counts.seen - Number(!!seen),
              page: read,
              rows: () => read.data?.items.filter((row) => row.id !== seen?.id).map(delivery),
            },
          ] as const;
          return (
            <>
              {node.question && question(node.question)}
              {node.blocker && blocker(node.blocker)}
              {node.fresh && delivery(node.fresh)}
              {seen && delivery(seen)}
              <div className="tv-seen">
                {sections.map(
                  ({ key, count }) =>
                    count > 0 && (
                      <button
                        key={key}
                        type="button"
                        data-issues={key === 'moreIssues' || undefined}
                        aria-expanded={expanded.has(key)}
                        aria-controls={id + key}
                        onClick={() => {
                          const next = new Set(expanded);
                          if (!next.delete(key)) next.add(key);
                          expand(next);
                        }}
                      >
                        {label(key)}
                        <span>{count}</span>
                        <ChevronDown size={14} aria-hidden />
                      </button>
                    ),
                )}
                {sections.map(
                  ({ key, count, page, rows }) =>
                    count > 0 && (
                      <div key={key} hidden={!expanded.has(key)} id={id + key}>
                        {expanded.has(key) && rows()}
                        <PageEnd page={page} />
                      </div>
                    ),
                )}
              </div>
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
        const special =
          reason && !['blocked', 'questions', 'awaitLeader', 'unassigned'].includes(reason);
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
  const [filter, select] = useState<'questions' | 'blockers' | 'unread'>();
  const tasks = usePage(
    'flat',
    { filter: filter === 'questions' ? 'questions' : 'blockers' },
    !!filter && filter !== 'unread',
  );
  const results = usePage('results', { filter: 'unread' }, filter === 'unread');
  const rows =
    filter === 'unread'
      ? results.data?.items.map((row) => ({
          id: row.id,
          taskId: row.taskId,
          title: row.title,
          path: row.path,
        }))
      : tasks.data?.items.map(({ task, path, issue }) => ({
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
      {(['questions', 'blockers', 'unread'] as const).map(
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
                  {label(key === 'questions' ? 'questions' : 'newResults')} <b>{counts[key]}</b>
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
          <PageEnd page={filter === 'unread' ? results : tasks} />
        </div>
      )}
    </div>
  );
}
