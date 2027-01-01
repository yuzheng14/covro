import type { AttentionTarget } from '../../shared/types';

export function findQuestionCard(target: AttentionTarget, turnId?: string) {
  return [...document.querySelectorAll<HTMLElement>('[data-attention-id]')].find(
    (entry) =>
      entry.dataset.attentionKind === target.kind &&
      entry.dataset.attentionId === target.id &&
      (target.kind === 'question'
        ? entry.closest<HTMLElement>('[data-turn-id]')?.dataset.turnId
        : entry.dataset.actionTurnId) === turnId,
  );
}

/** A jump can pin a different prompt, even when there is no overlay yet. */
export function focusConversationItem(target: HTMLElement, block: 'start' | 'center' = 'center') {
  const box = target.closest<HTMLElement>('.conversation-scroll, .pending-actions');
  if (!box || !target.getClientRects().length) return false;
  const stickyHeight = parseFloat(getComputedStyle(box).getPropertyValue('--prompt-sticky-height'));
  const inset = (stickyHeight || 0) + 8;
  const rect = target.getBoundingClientRect();
  const offset = block === 'start' ? inset : Math.max(inset, (box.clientHeight - rect.height) / 2);
  // scrollIntoView also moves overflow-hidden ancestors, including the workspace shell.
  target.focus({ preventScroll: true });
  box.scrollTop += rect.top - box.getBoundingClientRect().top - box.clientTop - offset;
  return true;
}

/** Align the end marker, preserving the content's trailing padding. */
export function scrollToConversationEnd(box: HTMLElement | null, end: HTMLElement | null) {
  if (!box || !end) return;
  box.scrollTop +=
    end.getBoundingClientRect().bottom -
    box.getBoundingClientRect().top -
    box.clientTop -
    box.clientHeight;
}
