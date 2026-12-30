import { Quote } from 'lucide-react';
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { Button } from './ui/button';

function selectedReply() {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const element = common instanceof Element ? common : common.parentElement;
  // The path popover lives inside the Markdown tree but isn't part of the reply.
  if (element?.closest('.file-path-popover')) return;
  // Reject cross-message selections, tool output, questions and preview panes.
  const reply = element?.closest('[data-reply-id] > .message-content > .markdown');
  const reader = reply?.closest('.conversation-scroll');
  if (!reader) return;
  const text = selection.toString();
  if (!text.trim()) return;
  const rect = range.getBoundingClientRect();
  const bounds = reader.getBoundingClientRect();
  if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) return;
  return {
    text: text.replace(/^/gm, '> ') + '\n\n',
    x: Math.min(bounds.right - 84, Math.max(bounds.left + 84, rect.left + rect.width / 2)),
    // The range starts at the same upper edge in either selection direction.
    // Leave a 6px gap above the selection until the 44px button reaches the reader top.
    y: Math.max(bounds.top, rect.top - 44 - 6),
  };
}

/** Mount per draft so that even a delayed pointer release cannot move text between sessions. */
export function QuoteSelection({
  room,
  onQuote,
}: {
  room: number;
  onQuote: (quote: string) => void;
}) {
  const [quote, setQuote] = useState<ReturnType<typeof selectedReply>>();
  useEffect(() => {
    const update = () => setQuote(selectedReply());
    const hide = () => setQuote(undefined);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    document.addEventListener('selectionchange', update);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', hide);
    };
  }, []);
  if (!quote || quote.text.length > room) return null;
  return (
    <Button
      className="quote-selection"
      size="sm"
      style={{ left: quote.x, top: quote.y }}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => {
        window.getSelection()?.removeAllRanges();
        setQuote(undefined);
        onQuote(quote.text);
      }}
    >
      <Quote size={15} aria-hidden="true" />
      {t('conversation:quote_selection')}
    </Button>
  );
}
