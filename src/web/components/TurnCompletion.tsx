import { useRef } from 'react';
import { t } from '../i18n';
import type { TurnView } from '../../shared/types';
import { formatTurnCompletedAt, formatTurnDuration } from '../lib/turn-timing';
import { formatTokenCount } from '../lib/context-usage';
import { formatTurnTps } from '../lib/turn-tps';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
import { Icon } from './Icon';
import { ReplyCopyButton } from './ReplyCopyButton';

export function TurnCompletion({ turn }: { turn: TurnView }) {
  const reveal = useRef<{ from: number; to: number } | undefined>(undefined);
  if (turn.status !== 'completed') return null;
  const duration = formatTurnDuration(turn.durationMs);
  const completed = formatTurnCompletedAt(turn.completedAt);
  const tps = formatTurnTps(turn.outputTokens, turn.durationMs);
  const reply = turn.items.findLast(
    (item) => item.type === 'agentMessage' && !item.sessionMessage && item.text?.trim(),
  )?.text;
  return (
    <div
      className="turn-completion"
      role="group"
      aria-label={t('conversation:turn_completion_details')}
    >
      {reply && <ReplyCopyButton text={reply} />}
      <details
        className="turn-stats"
        onToggle={(event) => {
          // At the bottom of a short viewport the expanded metrics can sit behind the composer.
          const details = event.currentTarget;
          const reader = details.closest('.conversation-scroll');
          if (!reader) return;
          if (!details.open) {
            // Undo only our own reveal, never a reader's intervening scroll.
            const move = reveal.current;
            // Closing the last details can clamp scrollTop before the toggle event.
            if (move) {
              const limit = reader.scrollHeight - reader.clientHeight;
              if (Math.abs(reader.scrollTop - Math.min(move.to, limit)) <= 1)
                reader.scrollTop = move.from;
            }
            reveal.current = undefined;
            return;
          }
          const clipped =
            details.getBoundingClientRect().bottom - reader.getBoundingClientRect().bottom;
          if (clipped > 0) {
            const from = reader.scrollTop;
            reader.scrollTop += Math.ceil(clipped);
            reveal.current = { from, to: reader.scrollTop };
          }
        }}
      >
        <summary>
          <span className="turn-completion-status">
            <Icon name="check" size={14} />
            <span className="sr-only">{t('common:completed')} · </span>
          </span>
          <span>
            {duration
              ? t('conversation:took', { v0: duration })
              : t('conversation:duration_unknown')}
          </span>
          <Icon name="chevron" size={14} />
        </summary>
        <div className="turn-stats-body">
          <span>
            {' '}
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="turn-tps" tabIndex={0}>
                    {tps === undefined
                      ? t('conversation:tps_unknown')
                      : t('conversation:average_tps', { v0: tps })}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {tps === undefined
                    ? t('conversation:tps_cannot_be_calculated_without_complete_token_counts')
                    : t('conversation:output_tokens_including_reasoning_total_turn_duration_in', {
                        v0: formatTokenCount(turn.outputTokens),
                      })}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </span>
          <span className="turn-tokens">
            <span aria-hidden="true" className="turn-stat-separator">
              {' '}
              ·{' '}
            </span>
            {turn.totalTokens === undefined
              ? t('conversation:turn_tokens_unknown')
              : t('conversation:turn_tokens', { tokens: formatTokenCount(turn.totalTokens) })}
          </span>
          <span>
            <span aria-hidden="true" className="turn-stat-separator">
              {' '}
              ·{' '}
            </span>
            {completed ? (
              <>
                {t('conversation:completed_at')}{' '}
                <time dateTime={completed.dateTime}>{completed.label}</time>
              </>
            ) : (
              t('conversation:completion_time_unknown')
            )}
          </span>
        </div>
      </details>
    </div>
  );
}
