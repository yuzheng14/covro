import type { AgentNotification, AttentionTarget } from '../../shared/types';
import { scopeKey } from '../../shared/workspace-scope';

export type NotificationTarget =
  | AttentionTarget
  | {
      kind: 'agent';
      id: string;
      turnId?: string;
      itemId?: string;
    };

export interface NotificationDestination {
  threadId: string;
  projectId: string;
  target?: NotificationTarget;
}

const fragment = '#notification=';
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 4096;

export function agentDestination(notice: AgentNotification): NotificationDestination {
  const { id, threadId, projectId, turnId, itemId } = notice;
  return {
    threadId,
    projectId: scopeKey(projectId),
    target: { kind: 'agent', id, turnId, itemId },
  };
}

function identifiers({
  threadId,
  projectId,
  target,
}: NotificationDestination): NotificationDestination {
  return {
    threadId,
    projectId,
    ...(target && {
      target: {
        kind: target.kind,
        id: target.id,
        ...(target.kind === 'agent' && { turnId: target.turnId, itemId: target.itemId }),
      },
    }),
  };
}

export function notificationURL(destination?: NotificationDestination): string {
  return destination
    ? `/${fragment}${encodeURIComponent(JSON.stringify(identifiers(destination)))}`
    : '/';
}

/** Notification navigation contains identifiers only; never trust arbitrary URLs or payloads. */
export function parseNotificationURL(value: unknown): NotificationDestination | undefined {
  if (typeof value !== 'string' || value.length > 32_768) return;
  try {
    const url = new URL(value, window.location.origin);
    if (
      url.origin !== window.location.origin ||
      url.pathname !== '/' ||
      !url.hash.startsWith(fragment)
    )
      return;
    const data = JSON.parse(decodeURIComponent(url.hash.slice(fragment.length)));
    if (!data || !identifier(data.threadId) || !identifier(data.projectId)) return;
    const target = data.target;
    if (
      target !== undefined &&
      (!target ||
        !['action', 'question', 'agent'].includes(target.kind) ||
        !identifier(target.id) ||
        (target.turnId !== undefined && !identifier(target.turnId)) ||
        (target.itemId !== undefined && !identifier(target.itemId)))
    )
      return;
    return identifiers(data);
  } catch {
    return;
  }
}
