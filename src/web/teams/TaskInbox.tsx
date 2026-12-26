import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { InboxEvent, Team, TeamInboxItem, TeamTask, TeamSource } from '../../shared/teams';
import { formatList, t } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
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

function state(item: TeamInboxItem, value = item.state) {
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
                {author(team, event)} · {state(item, event.state)}
                {event.resultVersion && ' · v' + event.resultVersion}
              </span>
              {event.note && <p>{event.note}</p>}
              {event.brief && <DecisionBrief inTask brief={event.brief} question={item.text} />}
              {decision && <p>{decision.answer}</p>}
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
  const unread =
    result.version === row.version &&
    result.audience === 'user' &&
    result.readVersion < row.version;
  return (
    <section className="ti-entry">
      <button type="button" className="ti-title" onClick={open}>
        <strong>{row.title}</strong>
        <span>v{row.version}</span>
        {unread && <span className="ti-new">{label('new')}</span>}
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

// Expanding a section or inspecting a receipt never mounts a result revision.
export function TaskInbox(props: TeamBoardProps & { task: TeamTask }) {
  const { task, team } = props;
  const materials = taskMaterials(task, team.results);
  return (['forYou', 'handoffs'] as const).map((section) => {
    const personal = section === 'forYou';
    const deliveries = materials[section];
    const others = personal ? [] : materials.separate;
    const entries = [...deliveries, ...others];
    if (!entries.length) return null;
    const pending = entries.filter(needsAttention);
    const ordered = pending.length
      ? [...pending, ...entries.filter((entry) => !needsAttention(entry))]
      : entries;
    return (
      <ResultList
        key={section}
        {...props}
        rows={deliveries.map((row) => row.result)}
        section={section}
      >
        {(open) => (
          <TaskSection
            className={'ti-inbox ' + section}
            title={label(section)}
            count={entries.length > 1 ? entries.length : undefined}
            attention={pending.length > 0}
            defaultOpen={personal || pending.length > 0}
          >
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
    );
  });
}
