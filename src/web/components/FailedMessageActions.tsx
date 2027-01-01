import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { FileAudio, FileVideo, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type { ItemView, PendingUserMessage } from '../../shared/types';
import type { AnswerProblem } from '../hooks/useAnswerRecovery';
import { hasSkillToken } from '../../shared/skills';
import { t } from '../i18n';
import { uploadDeadline } from '../lib/failed-uploads';
import { editBindings } from '../lib/input-references';
import { Button } from './ui/button';
import { AttachmentImage } from './ImagePreview';
import { ControlHint } from './ControlHint';
import './failed-message.css';

export interface FailureControls {
  messages: PendingUserMessage[];
  local?: (id: string) => import('../lib/message-outbox').Outgoing | undefined;
  open?: (threadId: string) => void;
  disabled: boolean;
  activeTurnId?: string;
  activeThreadId?: string;
  answerProblem?: (failure: PendingUserMessage) => AnswerProblem | undefined;
  onRecoverAnswer?: (failure: PendingUserMessage) => Promise<AnswerProblem | undefined>;
  onRetry: (failure: PendingUserMessage, content: ItemView, edited: boolean) => Promise<boolean>;
  onDelete: (failure: PendingUserMessage) => Promise<void>;
}
export const FailedMessages = createContext<FailureControls | undefined>(undefined);

function useUploadClock(deadline: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(deadline) || deadline <= now) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(2_147_483_647, Math.max(0, deadline - Date.now())),
    );
    return () => window.clearTimeout(timer);
  }, [deadline, now]);
  return now;
}

export function FailedMessageActions({
  item,
  children,
  unknown,
}: {
  item: ItemView;
  children: ReactNode;
  unknown?: boolean;
}) {
  const controls = useContext(FailedMessages);
  const failure = controls?.messages.find(
    (m) =>
      m.id === item.clientId && (unknown ? m.interrupted : m.status === 'failed') && m.recovery,
  );
  const [edit, setEdit] = useState<ItemView>();
  // A confirmation applies to one turn only, even if the task changes while it is open.
  const [confirmation, setConfirm] = useState<'remove' | { turnId?: string }>();
  const confirm =
    confirmation === 'remove'
      ? 'remove'
      : confirmation && confirmation.turnId === controls?.activeTurnId
        ? 'send'
        : undefined;
  const resend = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const trash = useRef<HTMLButtonElement>(null);
  const local = failure?.recovery === 'local' ? controls?.local?.(failure.id) : undefined;
  const uncertain = local?.phase === 'missing';
  const notice = useId();
  const original = item.submittedFileInput ? { ...item, text: item.submittedFileInput.text } : item;
  const payload = edit ?? original;
  const deadline = uploadDeadline(local?.attachments, payload.attachments);
  const now = useUploadClock(deadline);
  const expired = deadline <= now;
  const status = (
    <span
      className={
        unknown || uncertain || local?.phase === 'ready'
          ? 'submission-status'
          : 'submission-status inline-error'
      }
      role="status"
      data-unconfirmed={uncertain || undefined}
    >
      {t(
        uncertain
          ? local.threadId
            ? 'conversation:receipt_missing'
            : 'conversation:create_missing'
          : local?.phase === 'ready'
            ? 'conversation:first_ready'
            : failure?.interrupted
              ? 'conversation:submission_interrupted'
              : unknown
                ? 'conversation:submission_unknown'
                : 'conversation:submission_failed',
      )}
    </span>
  );
  if (!controls || !failure || item.sessionMessage || item.questionReplies?.length)
    return (
      <>
        {children}
        {status}
      </>
    );
  // A local deadline cannot prove that an upload has expired at the gateway.
  // Missing receipts replay the same request. Fresh sends revalidate the files.
  const disabled = controls.disabled || busy;
  if (local?.threadId && local.creationId && !controls.activeThreadId)
    return (
      <>
        {children}
        <div className="failed-actions">
          {status}
          <Button className="ui-button" size="sm" onClick={() => controls.open?.(local.threadId!)}>
            {t('conversation:open_first')}
          </Button>
        </div>
      </>
    );
  const switched = controls.activeTurnId !== failure.turnId;
  const append = controls.activeTurnId && switched;
  const fresh = !!edit || !uncertain;
  const canSend = Boolean(
    payload.text?.trim() || payload.images?.length || payload.attachments?.length,
  );
  const cancel = () => {
    if (confirm === 'send') {
      setConfirm(undefined);
      requestAnimationFrame(() => (edit ? action : resend).current?.focus({ preventScroll: true }));
      return;
    }
    const button = edit ? editButton : trash;
    setEdit(undefined);
    setConfirm(undefined);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  const perform = async () => {
    if (sending.current || (confirm !== 'remove' && disabled)) return;
    if ((failure.interrupted || (append && fresh)) && !confirm) {
      setConfirm({ turnId: controls.activeTurnId });
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      if (confirm === 'remove') await controls.onDelete(failure);
      else
        await controls.onRetry(
          failure,
          {
            ...payload,
            submittedSkills: payload.submittedSkills?.filter((skill) =>
              hasSkillToken(payload.text ?? '', skill.name),
            ),
          },
          !!edit,
        );
    } finally {
      sending.current = false;
      setConfirm(undefined);
      setBusy(false);
    }
  };
  const remove = (name: string, onRemove: () => void) => (
    <Button
      className="ui-button"
      size="icon"
      variant="ghost"
      aria-label={t('conversation:remove_failed_attachment', { name })}
      disabled={busy || !!confirm}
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
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229 ||
          (event.target instanceof HTMLTextAreaElement && event.key === 'Enter')
        ) {
          event.stopPropagation();
          return;
        }
        if (event.key === 'Escape' && (edit || confirm) && !busy) {
          event.stopPropagation();
          cancel();
        }
      }}
    >
      {edit ? (
        <div className="failed-editor">
          <textarea
            autoFocus
            className="ui-input"
            aria-describedby={local && !confirm && (uncertain || switched) ? notice : undefined}
            rows={Math.min(8, Math.max(3, (edit.text ?? '').split('\n').length))}
            maxLength={100000}
            aria-label={t('conversation:edit_message')}
            value={edit.text ?? ''}
            disabled={busy || !!confirm}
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
              {uploadDeadline(local?.attachments, [a]) <= now && (
                <span className="ui-error">{t('conversation:expired_file')}</span>
              )}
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
                const name = t('common:image_number', { v0: index + 1 });
                return (
                  <div key={index}>
                    <AttachmentImage dataUrl={src} label={name} />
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
      {local && !confirm && (
        <div className="local-message-notice" id={notice}>
          {uncertain && edit && (
            <div>
              {t(local.threadId ? 'conversation:edit_warning' : 'conversation:create_missing')}
            </div>
          )}
          {local.threadId && switched && (!fresh || !append) && (
            <div>{t(fresh ? 'conversation:new_turn' : 'conversation:original_target')}</div>
          )}
        </div>
      )}
      {expired && !confirm && (
        <p className="local-message-notice" role="status">
          {t('conversation:expired_upload')}
        </p>
      )}
      <div className="failed-actions" aria-busy={busy}>
        {edit || confirm ? (
          <>
            {confirm && (
              <span role="alert">
                {t(
                  confirm === 'send'
                    ? failure.interrupted
                      ? 'conversation:duplicate_warning'
                      : 'conversation:confirm_new_target'
                    : local
                      ? 'conversation:confirm_remove_local'
                      : failure.interrupted
                        ? 'conversation:confirm_dismiss'
                        : 'conversation:confirm_delete_message',
                )}
              </span>
            )}
            <Button
              className="ui-button"
              variant="ghost"
              size="sm"
              key={confirm ?? 'edit'}
              autoFocus={!!confirm}
              onClick={cancel}
              disabled={busy}
            >
              {t('common:cancel')}
            </Button>
            <Button
              className="ui-button"
              ref={action}
              variant={confirm === 'remove' ? 'destructive' : 'default'}
              size="sm"
              onClick={perform}
              disabled={confirm === 'remove' ? busy : disabled || !canSend}
            >
              {t(
                confirm === 'send'
                  ? append && failure.interrupted
                    ? 'conversation:add_to_current_task'
                    : 'conversation:confirm_send'
                  : confirm === 'remove'
                    ? local
                      ? 'conversation:remove_local'
                      : failure.interrupted
                        ? 'conversation:dismiss'
                        : 'conversation:delete_failed'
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
              ref={resend}
              className="ui-button failed-retry"
              disabled={disabled}
              onClick={perform}
            >
              <RotateCcw size={14} />
              {t(
                append && fresh
                  ? 'conversation:add_to_current_task'
                  : failure.interrupted
                    ? 'conversation:send_again'
                    : 'conversation:retry_message',
              )}
            </Button>
            <ControlHint content={t('conversation:edit_message')}>
              <Button
                className="ui-button"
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
            <ControlHint
              content={t(
                local
                  ? 'conversation:remove_local'
                  : failure.interrupted
                    ? 'conversation:dismiss_notice'
                    : 'conversation:delete_message',
              )}
            >
              <Button
                className="ui-button"
                ref={trash}
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={t(
                  local
                    ? 'conversation:remove_local'
                    : failure.interrupted
                      ? 'conversation:dismiss_notice'
                      : 'conversation:delete_message',
                )}
                onClick={() => setConfirm('remove')}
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
