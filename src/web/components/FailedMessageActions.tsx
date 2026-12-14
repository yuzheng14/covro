import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { FileAudio, FileVideo, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type { ItemView, PendingUserMessage } from '../../shared/types';
import { hasSkillToken } from '../../shared/skills';
import { t } from '../i18n';
import { editBindings } from '../lib/input-references';
import { Button } from './ui/button';
import { ControlHint } from './ControlHint';
import './failed-message.css';

export interface FailureControls {
  messages: PendingUserMessage[];
  disabled: boolean;
  activeTurnId?: string;
  onRetry: (failure: PendingUserMessage, content: ItemView) => Promise<boolean>;
  onDelete: (failure: PendingUserMessage) => Promise<void>;
}
export const FailedMessages = createContext<FailureControls | undefined>(undefined);

export function FailedMessageActions({ item, children }: { item: ItemView; children: ReactNode }) {
  const controls = useContext(FailedMessages);
  const failure = controls?.messages.find(
    (m) => m.id === item.clientId && m.status === 'failed' && m.recovery,
  );
  const [edit, setEdit] = useState<ItemView>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const trash = useRef<HTMLButtonElement>(null);
  const status = (
    <span className="submission-status inline-error" role="status">
      {t('conversation:submission_failed')}
    </span>
  );
  if (!controls || !failure || item.sessionMessage || item.questionReplies?.length)
    return (
      <>
        {children}
        {status}
      </>
    );
  const disabled = controls.disabled || busy;
  const append = controls.activeTurnId && controls.activeTurnId !== failure.turnId;
  const original = item.submittedFileInput ? { ...item, text: item.submittedFileInput.text } : item;
  const payload = edit ?? original;
  const canSend = Boolean(
    payload.text?.trim() || payload.images?.length || payload.attachments?.length,
  );
  const cancel = () => {
    const button = edit ? editButton : trash;
    setEdit(undefined);
    setConfirm(false);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  const perform = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (confirm) await controls.onDelete(failure);
      else
        await controls.onRetry(failure, {
          ...payload,
          submittedSkills: payload.submittedSkills?.filter((skill) =>
            hasSkillToken(payload.text ?? '', skill.name),
          ),
        });
    } finally {
      setBusy(false);
    }
  };
  const remove = (name: string, onRemove: () => void) => (
    <Button
      size="icon"
      variant="ghost"
      aria-label={t('conversation:remove_failed_attachment', { name })}
      disabled={busy}
      onClick={onRemove}
    >
      <X size={15} />
    </Button>
  );
  return (
    <div
      className="failed-message"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          (edit || confirm) &&
          !busy &&
          !event.nativeEvent.isComposing
        ) {
          event.stopPropagation();
          cancel();
        }
      }}
    >
      {edit ? (
        <div className="failed-editor">
          <textarea
            autoFocus
            rows={Math.min(8, Math.max(3, (edit.text ?? '').split('\n').length))}
            maxLength={100000}
            aria-label={t('conversation:edit_message')}
            value={edit.text ?? ''}
            disabled={busy}
            onChange={(e) => {
              const text = e.target.value;
              const files = editBindings(
                edit.text ?? '',
                text,
                edit.submittedFileInput?.files,
                e.target.selectionStart,
              );
              setEdit({
                ...edit,
                text,
                submittedFileInput: files.length ? { text, files } : undefined,
              });
            }}
          />
          {edit.attachments?.map((a) => (
            <div className="failed-attachment" key={a.id}>
              {a.kind === 'audio' ? <FileAudio size={16} /> : <FileVideo size={16} />}
              <bdi title={a.name}>{a.name}</bdi>
              {remove(a.name, () =>
                setEdit({
                  ...edit,
                  attachments: edit.attachments?.filter((other) => other.id !== a.id),
                }),
              )}
            </div>
          ))}
          {!!edit.images?.length && (
            <div className="failed-images">
              {edit.images.map((src, index) => {
                const name = t('conversation:sent_image', { v0: index + 1 });
                return (
                  <div key={index}>
                    <img src={src} alt={name} />
                    {remove(name, () =>
                      setEdit({ ...edit, images: edit.images?.filter((_, i) => i !== index) }),
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        children
      )}
      <div className="failed-actions" aria-busy={busy}>
        {edit || confirm ? (
          <>
            {confirm && <span role="alert">{t('conversation:confirm_delete_message')}</span>}
            <Button variant="ghost" size="sm" autoFocus={confirm} onClick={cancel} disabled={busy}>
              {t('common:cancel')}
            </Button>
            <Button
              variant={confirm ? 'destructive' : 'default'}
              size="sm"
              onClick={perform}
              disabled={confirm ? busy : disabled || !canSend}
            >
              {t(
                confirm
                  ? 'conversation:delete_failed'
                  : append
                    ? 'conversation:add_to_current_task'
                    : 'conversation:resend_message',
              )}
            </Button>
          </>
        ) : (
          <>
            {status}
            <Button
              variant="ghost"
              size="sm"
              className="failed-retry"
              disabled={disabled}
              onClick={perform}
            >
              <RotateCcw size={14} />
              {t(append ? 'conversation:add_to_current_task' : 'conversation:retry_message')}
            </Button>
            <ControlHint content={t('conversation:edit_message')}>
              <Button
                ref={editButton}
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={t('conversation:edit_message')}
                onClick={() => setEdit(original)}
              >
                <Pencil size={15} />
              </Button>
            </ControlHint>
            <ControlHint content={t('conversation:delete_message')}>
              <Button
                ref={trash}
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={t('conversation:delete_message')}
                onClick={() => setConfirm(true)}
              >
                <Trash2 size={15} />
              </Button>
            </ControlHint>
          </>
        )}
      </div>
    </div>
  );
}
