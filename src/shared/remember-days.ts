export const defaultRememberDays = 30;
export const maxRememberDays = 365;

export function validRememberDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= maxRememberDays;
}
