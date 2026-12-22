import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function TaskSection({
  className,
  title,
  count,
  attention,
  defaultOpen,
  children,
}: {
  className: string;
  title: string;
  count?: number;
  attention?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(defaultOpen ?? false);
  return (
    <div className={'tv-seen ' + className}>
      <button
        type="button"
        data-issues={attention || undefined}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {title}
        {count !== undefined && <span>{count}</span>}
        <ChevronDown size={14} aria-hidden />
      </button>
      <div id={id} hidden={!expanded}>
        {expanded && children}
      </div>
    </div>
  );
}
