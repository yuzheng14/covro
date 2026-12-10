import type { UsageWindow } from '../../shared/account-usage';
import { currentLocale } from '../i18n';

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
