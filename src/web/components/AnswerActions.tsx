import { useContext, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { ItemView, PendingUserMessage } from '../../shared/types';
import type { AnswerProblem } from '../hooks/useAnswerRecovery';
import { t } from '../i18n';
import { FailedMessages } from './FailedMessageActions';
import { ReplyCopyButton } from './ReplyCopyButton';
import { Button } from './ui/button';

export function AnswerActions({
  item,
  status,
}: {
  item: ItemView;
  status: PendingUserMessage['status'];
}) {
  const controls = useContext(FailedMessages);
  const failure = controls?.messages.find((m) => m.id === item.clientId && m.status === 'failed');
  const [error, setProblem] = useState<AnswerProblem>();
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);
  const resolved = failure && controls?.answerProblem?.(failure);
  const problem = resolved ?? error;
  const failed = status === 'failed';
  const switched = failure && failure.turnId !== controls?.activeTurnId;
  return (
    <div className="failed-message">
      <div className="failed-actions answer-actions" aria-busy={checking}>
        <span
          className={failed ? 'submission-status inline-error' : 'submission-status'}
          role="status"
        >
          {t(
            failed
              ? 'conversation:submission_failed'
              : status === 'submitted'
                ? 'workspace:answer_accepted'
                : 'workspace:answer_receipt_pending',
          )}
        </span>
        {failure && failed && !resolved && controls?.onRecoverAnswer && (
          <Button
            size="sm"
            variant="ghost"
            className="failed-retry"
            disabled={checking || controls.disabled}
            onClick={async () => {
              if (busy.current) return;
              busy.current = true;
              setChecking(true);
              try {
                setProblem(await controls.onRecoverAnswer!(failure));
              } finally {
                busy.current = false;
                setChecking(false);
              }
            }}
          >
            <RotateCcw size={14} />
            {t('workspace:answer_again')}
          </Button>
        )}
        <ReplyCopyButton text={item.questionReplies!.map((reply) => reply.answer).join('\n\n')} />
      </div>
      {failed && (problem || switched) && (
        <p className="answer-recovery-note" role="status">
          {problem ? t(`workspace:${problem}`) : t('workspace:answer_target_changed')}
        </p>
      )}
    </div>
  );
}
