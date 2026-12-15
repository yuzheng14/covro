// Only the gateway can opt a page into the password flow. Other modes do no session I/O.
export const passwordMode =
  typeof document !== 'undefined' &&
  Boolean(document.querySelector('meta[name="covro-auth"][content="password"]'));

export type SessionEnd = 'expired' | 'signedOut' | 'passwordChanged';
let onEnd: ((reason: SessionEnd) => void) | undefined;
let channel: BroadcastChannel | undefined;

export function watchSession(listener: (reason: SessionEnd) => void) {
  onEnd = listener;
  try {
    channel = new BroadcastChannel('covro-session');
    channel.onmessage = () => listener('expired');
  } catch {
    // The gateway also closes each tab's socket when the session ends.
  }
  return () => {
    onEnd = undefined;
    channel?.close();
    channel = undefined;
  };
}

export function endSession(reason: SessionEnd) {
  onEnd?.(reason);
  // Send only an invalidation. Each tab checks its own cookie against the gateway.
  if (reason !== 'expired') channel?.postMessage('check');
}

export function checkSessionResponse(status: number, code?: string) {
  if (status === 401 && (code === undefined || code === 'UNAUTHENTICATED')) endSession('expired');
}
