import { useState } from 'react';
import type { ActionResolution, PendingAction } from '../../shared/types';
import { t } from '../i18n';
import { ActionCard } from './ActionCard';
import { CommandDialog } from './CommandDialog';
import { Button } from './ui/button';

// The caller keys this form and its cancellation confirmation by native request.
export function SourceAction({
  action,
  projectName,
  name,
  threadId,
  disabled,
  onResolve,
}: {
  action: PendingAction;
  projectName: string;
  name: string;
  threadId: string;
  disabled: boolean;
  onResolve: (resolution: ActionResolution) => void;
}) {
  const [cancel, setCancel] = useState(false);
  return (
    <>
      <ActionCard
        action={action}
        sourceSession={name}
        disabled={disabled}
        onResolve={(resolution) => {
          if (
            'decision' in resolution &&
            resolution.decision === 'cancel' &&
            ['command', 'network', 'file'].includes(action.kind)
          ) {
            setCancel(true);
          } else onResolve(resolution);
        }}
      />
      {cancel && (
        <CommandDialog
          open
          portal
          title={t('approvals:cancel_source_task')}
          className="approval-cancel"
          onClose={() => setCancel(false)}
        >
          <p>{t('approvals:confirm_source_cancel', { project: projectName, title: name })}</p>
          <code>{threadId}</code>
          <div className="project-dialog-actions">
            <Button
              variant="secondary"
              onClick={(event) => {
                event.currentTarget.closest('dialog')?.close();
                setCancel(false);
              }}
            >
              {t('approvals:keep_running')}
            </Button>
            <Button
              variant="destructive"
              disabled={disabled || !action.options.some((option) => option.id === 'cancel')}
              onClick={() => {
                setCancel(false);
                onResolve({ decision: 'cancel' });
              }}
            >
              {t('approvals:cancel_source_task')}
            </Button>
          </div>
        </CommandDialog>
      )}
    </>
  );
}
