import { CalendarClock, Check, ChevronDown, Copy } from 'lucide-react';
import { useId, useState } from 'react';
import { useCopyText } from '../hooks/useCopyText';
import { t } from '../i18n';
import { Button } from './ui/button';
import './automation-card.css';

// Keep phrasing content valid when a card occurs between words in a paragraph.
export function AutomationCard({ automationId }: { automationId: string }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const { feedback, copy } = useCopyText();
  return (
    <span className="automation-card">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? detailsId : undefined}
        onClick={() => setExpanded(!expanded)}
      >
        <CalendarClock size={18} aria-hidden="true" />
        <span>{t('conversation:automation_unavailable')}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {expanded && (
        <span id={detailsId} className="automation-id">
          <code dir="ltr">{automationId}</code>
          <Button variant="ghost" size="sm" onClick={() => void copy(automationId)}>
            {feedback === 'copied' ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            {t('conversation:copy_automation_id')}
          </Button>
          <span role="status">
            {feedback === 'copied' && <span className="sr-only">{t('common:copied')}</span>}
            {feedback === 'failed' && t('sidebar:copy_failed_select_and_copy_the_id_manually')}
          </span>
        </span>
      )}
    </span>
  );
}
