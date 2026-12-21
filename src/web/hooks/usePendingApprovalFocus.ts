import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/** Native approvals can disappear under keyboard focus, including after a decision in another tab. */
export function usePendingApprovalFocus(
  threadId: string | undefined,
  header: RefObject<HTMLElement | null>,
) {
  const focused = useRef<{ threadId?: string; target: HTMLElement; card: HTMLElement } | null>(
    null,
  );
  useLayoutEffect(() => {
    const last = focused.current;
    if (!last) return;
    const active = document.activeElement;
    if (last.threadId !== threadId || (active !== last.target && active !== document.body)) {
      focused.current = null;
      return;
    }
    // Browsers may still report a newly disabled button as the active element.
    if (last.target.isConnected && !last.target.matches(':disabled')) return;
    focused.current = null;
    // Keep focus on this request while its controls are disabled. Never jump to
    // a replacement request, another decision button or the mobile keyboard.
    (last.card.isConnected ? last.card : header.current)?.focus({ preventScroll: true });
  });

  return {
    onFocus(event: FocusEvent<HTMLElement>) {
      const target = event.target;
      const card = target.closest<HTMLElement>('[data-request="approval"]');
      focused.current = card ? { threadId, target, card } : null;
    },
    onBlur() {
      const last = focused.current;
      // A DOM removal can also fire blur. Give the current layout effect a
      // chance to recover it, then forget explicit blurs, even onto blank space.
      queueMicrotask(() => {
        if (focused.current === last) focused.current = null;
      });
    },
  };
}
