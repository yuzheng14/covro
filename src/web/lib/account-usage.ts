import type { UsageGroup, UsageWindow } from '../../shared/account-usage';
import { currentLocale, t } from '../i18n';

/** Display-only percentage for a metered quota window. */
export function remainingQuotaPercent(window: UsageWindow | null): number | null {
  const used = window?.usedPercent;
  if (used == null || !Number.isFinite(used) || used < 0) return null;
  return Math.max(0, 100 - used);
}

export function formatQuotaPercent(value: number): string {
  return new Intl.NumberFormat(currentLocale(), {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(value / 100);
}

export function formatQuotaDuration(minutes: number | null): string | null {
  if (minutes === null) return null;
  const unit =
    minutes > 0 && minutes % 1440 === 0
      ? 'day'
      : minutes > 0 && minutes % 60 === 0
        ? 'hour'
        : 'minute';
  return new Intl.NumberFormat(currentLocale(), {
    style: 'unit',
    unit,
    unitDisplay: 'long',
    maximumFractionDigits: 1,
  }).format(minutes / (unit === 'day' ? 1440 : unit === 'hour' ? 60 : 1));
}

export function formatQuotaRemaining(remaining: number | null): string {
  return remaining === null
    ? t('account:usageUnknown')
    : t('account:remaining', { value: formatQuotaPercent(remaining) });
}

export function quotaSpendDetails({
  used,
  limit,
  unit,
  remainingPercent,
}: NonNullable<UsageGroup['individualLimit']>): string[] {
  const unitLabel = unit === 'usd' ? 'USD' : t('account:credits');
  const details = [];
  if (used !== null) details.push(t('account:reportedUsed', { value: `${used} ${unitLabel}` }));
  if (limit === 'unlimited') return [...details, t('account:unlimited')];
  if (limit !== null) details.push(t('account:reportedLimit', { value: `${limit} ${unitLabel}` }));
  if (remainingPercent !== null) details.push(formatQuotaRemaining(remainingPercent));
  return details;
}
