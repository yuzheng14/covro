import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

export function TaskSection({
  className,
  title,
  icon: Icon,
  count,
  children,
}: {
  className: string;
  title: string;
  icon?: LucideIcon;
  count?: number;
  children: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={'tv-seen ' + className}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {Icon && <Icon size={16} aria-hidden />}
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
