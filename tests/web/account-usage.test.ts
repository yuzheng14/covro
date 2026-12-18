import { describe, expect, it } from 'vitest';
import { formatQuotaReset, quotaCredits } from '../../src/web/lib/account-usage';

describe('sidebar Credits', () => {
  const unknown = { balance: null, hasCredits: null, unlimited: null };
  it('distinguishes missing, unknown, available and depleted credits', () => {
    expect(quotaCredits(null)).toBeUndefined();
    expect(quotaCredits(unknown)).toEqual({ detail: 'Credits · 未报告余额' });
    expect(quotaCredits({ ...unknown, hasCredits: true })).toEqual({
      detail: 'Credits 可用',
      badge: { label: 'Credits 可用' },
    });
    expect(quotaCredits({ ...unknown, hasCredits: false })).toEqual({ detail: '无可用 credits' });
    expect(quotaCredits({ ...unknown, hasCredits: false, balance: '0' })).toEqual({
      detail: 'Credits 剩余 0 · 无可用 credits',
    });
  });
  it('does not offer unavailable amounts, or turn unreported balances into zero', () => {
    for (const balance of ['0.00', '-1', ' ', '?']) {
      expect(quotaCredits({ ...unknown, balance })?.badge).toBeUndefined();
    }
    expect(quotaCredits({ ...unknown, balance: '3', hasCredits: false })?.badge).toBeUndefined();
    expect(quotaCredits({ ...unknown, balance: '0', unlimited: true })).toEqual({
      detail: 'Credits · 无限额度',
      badge: { label: '∞ Credits' },
    });
  });
  it('keeps the amount exactly as reported even without the availability flag', () => {
    const amount = '100000000000000000000000000000000009.1234567890000';
    expect(quotaCredits({ ...unknown, balance: amount })).toEqual({
      detail: 'Credits 剩余 ' + amount,
      badge: { amount, label: 'Credits' },
    });
  });
});

describe('relative sidebar reset times', () => {
  const now = Date.parse('2026-12-31T23:59:30Z');
  it.each([
    [-1, '重置时间已过，请刷新确认当前额度'],
    [0, '重置时间已过，请刷新确认当前额度'],
    [1, '即将重置'],
    [59_999, '即将重置'],
    [60_000, '约 1分钟后重置'],
    [3_599_999, '约 59分钟后重置'],
    [3_600_000, '约 1小时后重置'],
    [7_200_000, '约 2小时后重置'],
    [86_399_999, '约 24小时后重置'],
    [86_400_000, '约 1天后重置'],
    [345_600_000, '约 4天后重置'],
  ] as const)('formats a reset %i ms from now across midnight', (distance, expected) => {
    expect(formatQuotaReset((now + distance) / 1000, now)).toBe(expected);
  });
  it('does not infer a reset from the quota duration or an invalid timestamp', () => {
    for (const value of [null, NaN, Infinity])
      expect(formatQuotaReset(value, now)).toBe('未报告重置时间');
  });
});
