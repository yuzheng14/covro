import type { ReactNode } from 'react';
import { ArrowUpRight, ChevronRight, FileText, History } from 'lucide-react';
import type { InboxEvent, Team, TeamInboxItem, TeamTask, TeamSource } from '../../shared/teams';
import { formatList, t } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { Verification, responseText } from './Acceptance';
import { DecisionBrief } from './DecisionBrief';
import { TaskSection } from './TaskSection';
import { ResultList } from './ResultDetails';
import { pendingReceipt, taskMaterials, type Material } from './task-materials';
import './task-inbox.css';

function author(team: Team, event: InboxEvent) {
  return event.actor.kind === 'user'
    ? t('teamFollowups:byUser')
    : memberName(team, event.actor.threadId);
}

function state(
  item: TeamInboxItem,
  value = item.state,
  acceptance = item.history.at(-1)?.acceptance,
) {
  if (value === 'forwarded' && acceptance) return t('teamFollowups:acceptance');
  return t(
    'teamFollowups:inbox_' + (value === 'forwarded' && item.kind === 'result' ? 'shared' : value),
  );
}

function ProcessingHistory({
  team,
  task,
  item,
}: {
  team: Team;
  task: TeamTask;
  item: TeamInboxItem;
}) {
  if (!item.history.length) return null;
  return (
    <TaskSection
      className="ti-history"
      title={t('teamFollowups:inboxHistory')}
      count={item.history.length}
    >
      <ol>
        {item.history.map((event, index) => {
          const decision =
            event.decisionVersion &&
            task.decisions?.find((d) => d.version === event.decisionVersion);
          return (
            <li key={index}>
              <span>
                {author(team, event)} · {state(item, event.state, event.acceptance)}
                {event.resultVersion && ' · v' + event.resultVersion}
              </span>
              {event.note && <p>{event.note}</p>}
              {event.brief && <DecisionBrief inTask brief={event.brief} question={item.text} />}
              <Verification value={event.acceptance} />
              {decision && <p>{responseText(decision)}</p>}
            </li>
          );
        })}
      </ol>
    </TaskSection>
  );
}

type Context = Pick<TeamBoardProps, 'team' | 'onOpenSource'> & { task: TeamTask };

function Origin({
  team,
  source,
  onOpenSource,
}: Pick<Context, 'team' | 'onOpenSource'> & { source: TeamSource }) {
  const available = canOpen(team, source);
  return (
    <button
      className="ti-origin"
      type="button"
      disabled={!available}
      onClick={() => onOpenSource(source)}
    >
      {memberName(team, source.threadId)}
      {available && <ArrowUpRight size={14} aria-hidden />}
    </button>
  );
}

function Receipt({
  item,
  attached,
  ...context
}: Context & { item: TeamInboxItem; attached?: boolean }) {
  const last = item.history.at(-1);
  const { task, team } = context;
  const sameAuthor = last?.actor.kind === 'agent' && last.actor.threadId === item.source.threadId;
  const waiting =
    task.decisionPending &&
    last?.decisionVersion &&
    task.decisions?.at(-1)?.version === last.decisionVersion;
  return (
    <div className="ti-receipt">
      {!attached && (
        <span>
          {t('teamFollowups:inbox_' + item.kind)}
          {item.resultVersion && ' · v' + item.resultVersion}
        </span>
      )}
      <span className="ti-state" data-state={item.state}>
        {state(item)}
      </span>
      {waiting && <span>{t('teamFollowups:pendingChanges')}</span>}
      {!!item.options?.length && (
        <span className="ti-choices">
          {t('teamFollowups:choices', { options: formatList(item.options) })}
        </span>
      )}
      <div className="ti-line">
        <Origin {...context} source={item.source} />
        {pendingReceipt(item) && last?.note && (
          <p className="ti-note">
            {!sameAuthor && author(team, last) + ' · '}
            {last.note}
          </p>
        )}
        <ProcessingHistory {...context} item={item} />
      </div>
    </div>
  );
}

function Delivery({ row, open, ...context }: Context & { row: Material; open: () => void }) {
  const { result, receipts } = row;
  return (
    <section className="ti-entry">
      <button type="button" className="ti-title" onClick={open}>
        <strong>{row.title}</strong>
        <span>v{row.version}</span>
        <ChevronRight size={16} aria-hidden />
      </button>
      {!receipts.length && <Origin {...context} source={result.source} />}
      {receipts.map((item) => (
        <Receipt key={item.id} item={item} attached {...context} />
      ))}
    </section>
  );
}

function needsAttention(entry: Material | TeamInboxItem) {
  return 'receipts' in entry ? entry.receipts.some(pendingReceipt) : pendingReceipt(entry);
}

// Only the reader acknowledges a result. Previews and collaboration history stay read-only.
export function TaskInbox(
  props: TeamBoardProps & { task: TeamTask; resultsComplete: boolean; children?: ReactNode },
) {
  const { task, team, resultsComplete } = props;
  const { forYou, handoffs, separate } = taskMaterials(task, team.results);
  const final = task.finalResult;
  const others = forYou.filter(
    ({ result }) => result.id !== final?.resultId || result.version !== final.version,
  );
  const done = task.status === 'done';
  // A shared revision has one public link. Its processing events belong with the team.
  const entries = [...handoffs, ...separate, ...forYou.flatMap((row) => row.receipts)];
  const ordered = entries.sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)));
  return (
    <>
      {final && (
        <ResultList {...props}>
          {(open) => (
            <section className="td-results td-final">
              <h3>{t('teamFollowups:finalVersion', { version: final.version })}</h3>
              <button
                type="button"
                data-result-id={final.resultId}
                data-result-version={final.version}
                className="ti-title td-result"
                onClick={() => open(final)}
              >
                <FileText size={19} aria-hidden />
                <strong>{final.title}</strong>
                <ChevronRight size={17} aria-hidden />
              </button>
            </section>
          )}
        </ResultList>
      )}
      {!!others.length && (
        <ResultList {...props} section="forYou" rows={others.map((row) => row.result)}>
          {(open) => (
            <section className="forYou td-results">
              <h3>{label('forYou')}</h3>
              {others.map(({ result }) => (
                <button
                  key={result.id}
                  data-result-id={result.id}
                  data-result-version={result.version}
                  type="button"
                  className="ti-title td-result"
                  onClick={() => open(result)}
                >
                  <FileText size={19} aria-hidden />
                  <span>
                    <strong>{result.title}</strong>
                    {result.readVersion < result.version && (
                      <span className="ti-new">{label('new')}</span>
                    )}
                    {result.summary && result.summary !== result.title && (
                      <span className="td-excerpt">{result.summary}</span>
                    )}
                  </span>
                  <ChevronRight size={17} aria-hidden />
                </button>
              ))}
            </section>
          )}
        </ResultList>
      )}
      {done && resultsComplete && !final && !forYou.length && (
        <p className="td-empty">{label('noResult')}</p>
      )}
      {(!!ordered.length || !!props.children) && (
        <ResultList {...props} rows={handoffs.map((row) => row.result)} section="handoffs">
          {(open) => (
            <TaskSection
              className="ti-inbox handoffs"
              title={label('collaborationHistory')}
              icon={History}
            >
              {props.children}
              {ordered.map((entry) =>
                'receipts' in entry ? (
                  <Delivery
                    key={'result:' + entry.result.id + ':' + entry.version}
                    {...props}
                    row={entry}
                    open={() => open(entry.result, entry.version)}
                  />
                ) : (
                  <section key={'request:' + entry.id} className="ti-entry">
                    <p>{entry.text}</p>
                    <Receipt item={entry} {...props} />
                  </section>
                ),
              )}
            </TaskSection>
          )}
        </ResultList>
      )}
    </>
  );
}
