import type { UsageGroup, UsageWindow } from '../../shared/account-usage';
import type { SystemInfo } from '../../shared/types';
import {
  formatQuotaDuration,
  formatQuotaPercent,
  formatQuotaRemaining,
  quotaCredits,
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

export function SidebarAccountUsage({
  system,
  offline,
  settingsOpen,
  onOpen,
}: {
  system?: SystemInfo;
  offline: boolean;
  settingsOpen: boolean;
  onOpen: () => void;
}) {
  const { rings, status, details, source, credits } = usageIndicator(system, offline);
  const values = rings?.flatMap(({ remaining }) => (remaining === null ? [] : [remaining]));
  const tightest = values?.length ? Math.min(...values) : null;
  const badge = tightest === 0 ? credits?.badge : undefined;
  const title = t('account:title');
  return (
    // Keep the visible tooltip on the wrapper so Radix does not append a
    // second copy to the button's persistent accessible description.
    <ControlHint
      className="sidebar-quota-hint"
      side="top"
      tooltipClassName="sidebar-quota-tooltip"
      suppressed={settingsOpen}
      content={
        <>
          {rings ? (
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
          )}
          {credits && <span>{credits.detail}</span>}
        </>
      }
    >
      <button
        className="sidebar-quota"
        type="button"
        aria-label={title}
        aria-haspopup="dialog"
        onClick={onOpen}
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
        {badge ? (
          <span className="quota-credits">
            {badge.amount && <span className="quota-balance">{badge.amount}</span>} {badge.label}
          </span>
        ) : (
          tightest !== null && (
            <span className="quota-remaining">{formatQuotaPercent(tightest)}</span>
          )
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
      ...(remaining === 0 ? [t('account:exhausted')] : []),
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
  return {
    status: spend?.limit === 'unlimited' || unlimitedCredits ? 'unlimited' : 'unknown',
    details: details.length || group?.credits ? details : [t('account:noWindows')],
  };
}

function usageIndicator(
  system: SystemInfo | undefined,
  offline: boolean,
): UsageIndicator & { source?: string; credits?: ReturnType<typeof quotaCredits> } {
  const usage = system?.accountUsage;
  if (!system) return { status: 'loading', details: [t('account:loading')] };
  if (offline || system.connection === 'unavailable')
    return { status: 'unknown', details: [t('account:offline')] };
  if (system.connection === 'starting' || usage?.status === 'loading')
    return { status: 'loading', details: [t('account:loading')] };
  if (usage?.status === 'error') return { status: 'error', details: [t('account:refreshFailed')] };
  if (usage?.status !== 'ready')
    return { status: 'unknown', details: [t(`account:${usage?.status ?? 'unsupported'}`)] };

  const group =
    usage.groups.find(({ limitId }) => limitId === 'codex') ??
    (usage.groups.length === 1 ? usage.groups[0] : undefined);
  return {
    ...groupIndicator(group),
    credits: quotaCredits(group?.credits ?? null),
    source: group?.limitName ?? group?.limitId ?? undefined,
  };
}
