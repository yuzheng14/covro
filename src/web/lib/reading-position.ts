/** Persist geometry and IDs only. A turn can span many screens and rewrap on resize. */
export interface ReadingPosition {
  id: string;
  offset: number;
  block?: { reply: string; index: number; offset: number };
}

function firstIntersecting(elements: ArrayLike<Element>, top: number) {
  let start = 0;
  let end = elements.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (elements[middle]!.getBoundingClientRect().bottom <= top) start = middle + 1;
    else end = middle;
  }
  return start;
}

const replySelector = '[data-reply-id] > .message-content > .markdown';

export function readingPosition(box: HTMLElement): ReadingPosition | undefined {
  const { top, bottom } = box.getBoundingClientRect();
  const turns = box.querySelectorAll<HTMLElement>('[data-turn-id]');
  const turn = turns[firstIntersecting(turns, top)];
  if (!turn) return;
  const position: ReadingPosition = {
    id: turn.dataset.turnId!,
    offset: turn.getBoundingClientRect().top - top,
  };
  // Prefer a visible paragraph, heading or code block below the pinned prompt.
  const edge =
    box.parentElement?.querySelector('.sticky-prompt')?.getBoundingClientRect().bottom ?? top;
  const replies = turn.querySelectorAll<HTMLElement>(replySelector);
  const reply = replies[firstIntersecting(replies, edge)];
  if (!reply) return position;
  // If only a sliver of the previous block is visible, anchor the next readable
  // line instead. The heading and paragraph can have different mobile line heights.
  let index = firstIntersecting(reply.children, Math.min(bottom, edge + 8));
  if (reply.getBoundingClientRect().top > edge) {
    // The details control can push the reply just below the pinned prompt.
    // Follow its first readable paragraph across prompt and heading reflow.
    if (position.offset >= 0 || edge === top) return position;
    const heading = reply.firstElementChild;
    if (heading?.matches('h1,h2,h3,h4,h5,h6') && heading.nextElementSibling?.matches('p'))
      index = 1;
  }
  const rect = reply.children[index]?.getBoundingClientRect();
  if (rect && rect.top < bottom) {
    position.block = {
      reply: reply.closest<HTMLElement>('[data-reply-id]')!.dataset.replyId!,
      index,
      offset: rect.top - top,
    };
  }
  return position;
}

export function readingTarget(box: HTMLElement, position: ReadingPosition) {
  const turn = box.querySelector(`[data-turn-id="${CSS.escape(position.id)}"]`);
  if (!turn) return;
  const { block } = position;
  if (block) {
    const reply = turn.querySelector(
      `[data-reply-id="${CSS.escape(block.reply)}"] > .message-content > .markdown`,
    );
    const target = reply?.children[block.index];
    if (target) return { target, offset: block.offset };
  }
  return { target: turn, offset: position.offset };
}
