import { describe, expect, it } from 'vitest';
import { quotaCredits } from '../../src/web/lib/account-usage';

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
