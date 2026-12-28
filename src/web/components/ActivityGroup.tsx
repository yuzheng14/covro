import { NativeAgentRows } from './NativeAgentRows';
import type { NativeAgentProgress } from '../../shared/native-agent-progress';
import { reviewSummary } from '../lib/auto-review-labels';
import { t } from '../i18n';
import type { ReactNode } from 'react';
import type { ItemView } from '../../shared/types';
import { activityTarget, activityFailed, summarizeActivities } from '../lib/activity-groups';
import { CollapsibleActivity } from './CollapsibleActivity';
import { Icon } from './Icon';
import './activity-group.css';

export const activityLabels: Record<string, string> = {
  get collabAgentToolCall() {
    return t('conversation:agent_call');
  },
  get subAgentActivity() {
    return t('conversation:agent_event');
  },
  get commandExecution() {
    return t('common:run_command');
  },
  get fileChange() {
    return t('conversation:file_changes');
  },
  get reasoning() {
    return t('conversation:reasoning');
  },
  get mcpToolCall() {
    return t('conversation:tool_call');
  },
  get dynamicToolCall() {
    return t('conversation:tool_call');
  },
  get functionCallOutput() {
    return t('conversation:tool_call');
  },
  get webSearch() {
    return t('conversation:web_search');
  },
  get plan() {
    return t('conversation:execution_plan');
  },
  get enteredReviewMode() {
    return t('conversation:start_code_review');
  },
  get exitedReviewMode() {
    return t('conversation:code_review_results');
  },
};

export function ActivityGroup({
  items,
  agents,
  children,
}: {
  items: ItemView[];
  agents?: NativeAgentProgress[];
  children: ReactNode;
}) {
  const nativeOnly =
    agents &&
    items.every((item) => item.type === 'collabAgentToolCall' || item.type === 'subAgentActivity');
  const status = summarizeActivities(items);
  const active = status.running
    ? items.findLast((item) => {
        const state = item.autoReview?.status ?? item.status;
        return (state === 'inProgress' || state === 'running') && !activityFailed(item);
      })
    : undefined;
  const preview = active?.autoReview
    ? reviewSummary(active.autoReview)
    : active && activityTarget(active);
  const currentLabel = active?.autoReview
    ? t('approvals:automatic_review')
    : active && (activityLabels[active.type] ?? active.type);
  // Only render a bounded tail. Full output (including deferred items) stays in its disclosure.
  const tail = active?.output?.slice(-512).trimEnd().split('\n').slice(-2).join('\n');
  const states = [
    { count: status.running, label: t('common:running'), className: 'activity-group-running' },
    { count: status.failed, label: t('common:failed'), className: 'activity-group-problem' },
    { count: status.denied, label: t('common:denied'), className: 'activity-group-problem' },
    {
      count: status.timedOut,
      label: t('common:review_timed_out'),
      className: 'activity-group-attention',
    },
    {
      count: status.interrupted,
      label: t('conversation:aborted'),
      className: 'activity-group-attention',
    },
    {
      count: status.unknown,
      label: t('common:result_unconfirmed'),
      className: 'activity-group-attention',
    },
    { count: agents ? 0 : status.completed, label: t('common:completed'), className: '' },
  ].filter(({ count }) => count > 0);
  const stateLabel = states
    .map(({ label, count }) => t('conversation:activityState', { status: label, count }))
    .join(' · ');
  return (
    <CollapsibleActivity
      className="activity-group"
      group
      label={t('conversation:activities_2', {
        count: status.total,
        v0: status.total,
        v1: [currentLabel, preview, stateLabel]
          .filter(Boolean)
          .map((part) => ` · ${part}`)
          .join(''),
      })}
      summary={
        <>
          {active && (
            <span className="activity-current">
              <Icon name={active.autoReview ? 'shieldPending' : 'terminal'} size={17} />
              <span>
                {currentLabel}
                {preview && <code>{preview}</code>}
              </span>
              {tail && <code>{tail}</code>}
            </span>
          )}
          <Icon
            name={
              status.running
                ? 'refresh'
                : !agents && status.completed === status.total
                  ? 'check'
                  : 'terminal'
            }
            size={16}
          />
          <span className="activity-description">
            <span className="activity-label">
              {t('conversation:activities', { count: status.total, v0: status.total })}
            </span>
            {status.reviews > 0 && (
              <span className="activity-group-reviews">
                {t('conversation:includes_automatic_reviews', {
                  count: status.reviews,
                  v0: status.reviews,
                })}
              </span>
            )}
          </span>
          <span className="activity-group-status" role="status">
            {states.map(({ label, count, className }) => (
              <span key={label} className={className}>
                {t('conversation:activityState', { status: label, count })}
              </span>
            ))}
          </span>
        </>
      }
    >
      <div className="activity-group-items">
        {agents && <NativeAgentRows agents={agents} />}
        {nativeOnly ? (
          <CollapsibleActivity
            className="activity"
            label={t('common:technical_details')}
            summary={<span className="activity-description">{t('common:technical_details')}</span>}
          >
            {() => <div className="activity-group-items">{children}</div>}
          </CollapsibleActivity>
        ) : (
          children
        )}
      </div>
    </CollapsibleActivity>
  );
}
