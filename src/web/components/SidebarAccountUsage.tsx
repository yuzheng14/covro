import type { UsageGroup, UsageWindow } from '../../shared/account-usage';
import type { SystemInfo } from '../../shared/types';
import {
  formatQuotaDuration,
  formatQuotaPercent,
  formatQuotaRemaining,
  quotaSpendDetails,
  remainingQuotaPercent,
} from '../lib/account-usage';
import { formatDate, t } from '../i18n';
import { ControlHint } from './ControlHint';
import './sidebar-account-usage.css';

type Ring = {
  label: string;
  description: string;
  remaining: number | null;
};
type UsageIndicator =
  | { rings: [Ring] | [Ring, Ring]; status?: never; details?: never }
  | {
      rings?: never;
      status: 'loading' | 'unknown' | 'error' | 'unlimited';
      details: string[];
    };

const statusSymbols = {
  loading: '…',
  unknown: '?',
  error: '!',
  unlimited: '∞',
};

function QuotaRing({ ring, inner }: { ring: Ring; inner: boolean }) {
  const radius = inner ? 6 : 11;
  const remaining = ring.remaining;
  return (
    <g data-quota-ring={inner ? 'inner' : 'outer'}>
      <circle
        className="sidebar-quota-track"
        r={radius}
        cx="14"
        cy="14"
        strokeDasharray={remaining === null ? '1 2' : undefined}
      />
      {remaining !== null && remaining > 0 && (
        <circle
          className="sidebar-quota-fill"
          r={radius}
          cx="14"
          cy="14"
          pathLength="100"
          strokeDasharray={remaining === 100 ? undefined : `${remaining} 100`}
          transform="rotate(-90 14 14)"
        />
      )}
    </g>
  );
}

function QuotaIndicator({ rings, status, details, source }: UsageIndicator & { source?: string }) {
  const values = rings?.flatMap(({ remaining }) => (remaining === null ? [] : [remaining]));
  const tightest = values?.length ? Math.min(...values) : null;
  const title = t('account:title');
  return (
    <ControlHint
      asChild
      side="top"
      tooltipClassName="sidebar-quota-tooltip"
      toggleOnClick
      content={
        rings ? (
          <>
            <strong>{source ?? title}</strong>
            {rings.map((ring) => (
              <span key={ring.label}>
                {ring.label} · {ring.description}
              </span>
            ))}
          </>
        ) : (
          details.map((detail) => <span key={detail}>{detail}</span>)
        )
      }
    >
      <button
        className="sidebar-quota"
        type="button"
        aria-label={title}
        data-exhausted={tightest === 0 || undefined}
      >
        {rings ? (
          <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="none">
            {rings.map((ring, index) => (
              <QuotaRing key={ring.label} ring={ring} inner={index === 1} />
            ))}
          </svg>
        ) : (
          <span className="sidebar-quota-status" data-status={status} aria-hidden="true">
            {statusSymbols[status]}
          </span>
        )}
        {tightest !== null && (
          <span className="quota-remaining">{formatQuotaPercent(tightest)}</span>
        )}
      </button>
    </ControlHint>
  );
}

function windowRing(window: UsageWindow, fallbackLabel: string, ringLabel?: string): Ring {
  const duration = formatQuotaDuration(window.windowDurationMins) ?? fallbackLabel;
  const remaining = remainingQuotaPercent(window);
  return {
    label: ringLabel ? `${ringLabel} · ${duration}` : duration,
    description: [
      formatQuotaRemaining(remaining),
      window.resetsAt == null
        ? t('account:resetUnknown')
        : t('account:resetsAt', {
            time: formatDate(new Date(window.resetsAt * 1000), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
          }),
    ].join(' · '),
    remaining,
  };
}

function groupIndicator(group: UsageGroup | undefined): UsageIndicator {
  const { primary, secondary } = group ?? {};
  if (primary && secondary) {
    const primaryRing = { window: primary, label: t('account:primary') };
    const secondaryRing = { window: secondary, label: t('account:secondary') };
    const primaryLonger =
      primary.windowDurationMins !== null &&
      secondary.windowDurationMins !== null &&
      primary.windowDurationMins > secondary.windowDurationMins;
    const [outer, inner] = primaryLonger
      ? [primaryRing, secondaryRing]
      : [secondaryRing, primaryRing];
    return {
      rings: [
        windowRing(outer.window, outer.label, t('account:outerRing')),
        windowRing(inner.window, inner.label, t('account:innerRing')),
      ],
    };
  }
  if (primary) return { rings: [windowRing(primary, t('account:primary'))] };
  if (secondary) return { rings: [windowRing(secondary, t('account:secondary'))] };

  const spend = group?.individualLimit;
  const details = spend ? [t('account:individualLimit'), ...quotaSpendDetails(spend)] : [];
  const unlimitedCredits = group?.credits?.unlimited === true;
  if (unlimitedCredits) details.push(`${t('account:credits')} · ${t('account:unlimited')}`);
  return {
    status: spend?.limit === 'unlimited' || unlimitedCredits ? 'unlimited' : 'unknown',
    details: details.length ? details : [t('account:noWindows')],
  };
}

export function SidebarAccountUsage({
  system,
  offline,
}: {
  system?: SystemInfo;
  offline: boolean;
}) {
  const usage = system?.accountUsage;
  if (!system) return <QuotaIndicator status="loading" details={[t('account:loading')]} />;
  if (offline || system.connection === 'unavailable')
    return <QuotaIndicator status="unknown" details={[t('account:offline')]} />;
  if (system.connection === 'starting' || usage?.status === 'loading')
    return <QuotaIndicator status="loading" details={[t('account:loading')]} />;
  if (usage?.status === 'error')
    return <QuotaIndicator status="error" details={[t('account:refreshFailed')]} />;
  if (usage?.status !== 'ready')
    return (
      <QuotaIndicator status="unknown" details={[t(`account:${usage?.status ?? 'unsupported'}`)]} />
    );

  const group =
    usage.groups.find(({ limitId }) => limitId === 'codex') ??
    (usage.groups.length === 1 ? usage.groups[0] : undefined);
  return (
    <QuotaIndicator
      {...groupIndicator(group)}
      source={group?.limitName ?? group?.limitId ?? undefined}
    />
  );
}
