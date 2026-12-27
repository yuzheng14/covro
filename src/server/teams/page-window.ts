import { createHmac, randomBytes } from 'node:crypto';
import { AppError } from '../../shared/errors.js';
import type { TeamWindow } from '../../shared/team-pages.js';

export function changed(): never {
  throw new AppError('TEAM_VERSION_CONFLICT', 'Teams changed. Refresh and try again.', 409);
}
export function missing(): never {
  throw new AppError('TEAM_NOT_FOUND', 'Teams resource not found.', 404);
}

// Positions are meaningful only within an immutable, authorized query. A gateway
// restart deliberately expires them. They never grant access to the next page.
const key = randomBytes(32);
export function pageWindow(input: TeamWindow, scope: unknown) {
  const token = (position: number) =>
    position +
    '.' +
    createHmac('sha256', key)
      .update(JSON.stringify([scope, position]))
      .digest('base64url');
  const offset = input.cursor ? Number(input.cursor.split('.')[0]) : 0;
  if (
    input.cursor &&
    (!Number.isSafeInteger(offset) || offset <= 0 || input.cursor !== token(offset))
  )
    changed();
  const limit = input.limit ?? 20;
  return { offset, limit, next: (more: boolean) => (more ? token(offset + limit) : undefined) };
}
