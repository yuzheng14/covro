import { ArrowUpRight } from 'lucide-react';
import type { InboxEvent, Team, TeamInboxItem, TeamTask } from '../../shared/teams';
import { formatList, t } from '../i18n';
import { canOpen, memberName, type TeamBoardProps } from './board';
import { DecisionBrief } from './DecisionBrief';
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
    <details className="ti-history">
      <summary>{t('teamFollowups:inboxHistory')}</summary>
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
              {event.brief && <DecisionBrief brief={event.brief} question={item.text} />}
              {decision && <p>{decision.answer}</p>}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

// Read-only by construction. Neither disclosure nor navigation can claim, route or read a result.
export function TaskInbox({
  team,
  task,
  onOpenSource,
}: Pick<TeamBoardProps, 'team' | 'onOpenSource'> & { task: TeamTask }) {
  if (!task.inbox?.length) return null;
  return (
    <details className="ti-inbox">
      <summary>{t('teamFollowups:inboxTitle', { n: task.inbox.length })}</summary>
      {task.inbox.map((item) => {
        const last = item.history.at(-1);
        const { source } = item;
        const available = canOpen(team, source);
        const waiting =
          task.decisionPending &&
          last?.decisionVersion &&
          task.decisions?.at(-1)?.version === last.decisionVersion;
        return (
          <section key={item.id} data-state={item.state}>
            <div className="ti-line">
              <span>
                {t('teamFollowups:inbox_' + item.kind)}
                {item.resultVersion && ' · v' + item.resultVersion}
              </span>
              <span className="ti-state">{state(item)}</span>
              {waiting && <span>{t('teamFollowups:pendingChanges')}</span>}
            </div>
            <p>{item.text}</p>
            {!!item.options?.length && (
              <span>{t('teamFollowups:choices', { options: formatList(item.options) })}</span>
            )}
            {last?.note && (
              <p className="ti-note">
                {author(team, last)} · {last.note}
              </p>
            )}
            <div className="ti-line">
              <button type="button" disabled={!available} onClick={() => onOpenSource(source)}>
                {memberName(team, source.threadId)}{' '}
                {available && <ArrowUpRight size={14} aria-hidden />}
              </button>
              <ProcessingHistory team={team} task={task} item={item} />
            </div>
          </section>
        );
      })}
    </details>
  );
}
