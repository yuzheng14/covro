import type { Operation } from '../../shared/types';
import { intent, matchesReceipt, type Outgoing } from './message-outbox';

/** A live receipt can finish the same explicit send while its HTTP response is
 * still in transit. Neither a disconnect nor a late response starts a new POST. */
export class MessagePosts {
  private waiting = new Map<string, (receipt: Operation) => void>();

  receive(receipt: Operation) {
    this.waiting.get(receipt.clientOperationId)?.(receipt);
  }

  async submit(
    entry: Outgoing,
    send: (signal: AbortSignal) => Promise<Operation>,
    events: EventTarget = window,
  ) {
    const { id } = intent(entry);
    const controller = new AbortController();
    const offline = () => controller.abort();
    const live = new Promise<Operation>((resolve) => {
      this.waiting.set(id, (receipt) => {
        if (
          (receipt.status === 'acknowledged' || receipt.status === 'failed') &&
          matchesReceipt(entry, receipt)
        )
          resolve(receipt);
      });
    });
    events.addEventListener('offline', offline);
    try {
      return await Promise.race([
        live.then((operation) => ({ operation, live: true })),
        send(controller.signal).then((operation) => ({ operation, live: false })),
      ]);
    } finally {
      this.waiting.delete(id);
      events.removeEventListener('offline', offline);
    }
  }
}
