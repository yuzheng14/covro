export const HISTORY_PAGE_SIZE = 12;
export const INITIAL_HISTORY_TURNS = 6;

export type RetainedPosition = { beforeRetainedTurnId: string } | { retainedTurnId: string };

// Native cursors remain opaque to the gateway. Retained positions are local to one projection.
export function retainedPosition(
  value: string,
  id: string,
  epoch: string,
): RetainedPosition | undefined {
  let decoded;
  try {
    decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return;
  }
  if (decoded?.threadId !== id || decoded.epoch !== epoch) return;
  if (typeof decoded.retainedTurnId === 'string') return { retainedTurnId: decoded.retainedTurnId };
  if (typeof decoded.beforeRetainedTurnId === 'string')
    return { beforeRetainedTurnId: decoded.beforeRetainedTurnId };
}

export function historyCursor(
  threadId: string,
  epoch: string,
  position: { cursor: string } | { beforeTurnId: string } | RetainedPosition,
): string {
  return Buffer.from(JSON.stringify({ threadId, epoch, ...position })).toString('base64url');
}
