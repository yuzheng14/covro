import type { ItemView } from '../../shared/types';
import type { Outgoing } from './message-outbox';

// Only the browser outbox has a temporary upload lease. A gateway attachment
// can still be retried with its original id after this local deadline.
export function uploadDeadline(local: Outgoing['attachments'], selected: ItemView['attachments']) {
  let earliest = Infinity;
  for (const { id, expiresAt } of local ?? []) {
    if (expiresAt != null && selected?.some((file) => file.id === id))
      earliest = Math.min(earliest, expiresAt);
  }
  return earliest;
}
