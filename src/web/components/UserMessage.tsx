import { Image as ImageIcon } from 'lucide-react';
import { api } from '../lib/api';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import type { ItemView, PendingUserMessage } from '../../shared/types';
import { isImagePath } from '../lib/local-images';
import { AttachmentHistory, AttachmentImage, useImagePreview } from './ImagePreview';
import { LocalFileLink, MarkdownContent } from './MarkdownContent';
import { AnswerActions } from './AnswerActions';
import { FailedMessageActions } from './FailedMessageActions';
import { MessageMedia } from './MediaAttachments';
import { LocalAttachment } from './FilePath';
import { Button } from './ui/button';
import { Icon } from './Icon';

function UserMessageText({ text }: { text?: string }) {
  const id = useId();
  const textRef = useRef<HTMLParagraphElement>(null);
  const [previewHeight, setPreviewHeight] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const collapsed = previewHeight !== undefined && !expanded;

  useLayoutEffect(() => {
    const paragraph = textRef.current!;
    const viewport = window.visualViewport;
    const measure = () => {
      const limit = (viewport?.height ?? window.innerHeight) / 2;
      const height = paragraph.getBoundingClientRect().height;
      const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight);
      // Measure the full paragraph after wrapping, then clip at a whole line.
      setPreviewHeight(
        height > limit ? Math.max(1, Math.floor(limit / lineHeight)) * lineHeight : undefined,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    const resizeTarget = viewport ?? window;
    resizeTarget.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      resizeTarget.removeEventListener('resize', measure);
    };
  }, [text]);

  return (
    <>
      <div
        id={id}
        className="user-message-preview"
        data-collapsed={collapsed || undefined}
        style={{ maxHeight: collapsed ? previewHeight : undefined }}
      >
        <p className="user-text" ref={textRef}>
          {text}
        </p>
      </div>
      {previewHeight !== undefined && (
        <div className="user-message-disclosure" data-expanded={expanded || undefined}>
          <Button
            className="user-message-toggle"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={(event) => {
              const button = event.currentTarget;
              // Apply the new height before scrolling or saving the conversation anchor.
              flushSync(() => setExpanded(!expanded));
              if (expanded) {
                const scroll = button.closest('.conversation-scroll');
                if (!scroll) return;
                const padding = Number.parseFloat(getComputedStyle(scroll).scrollPaddingTop) || 0;
                // The shorter message can clamp scrollTop while leaving just the
                // toggle visible. Reveal the preview without pushing the toggle below the fold.
                const bounds = scroll.getBoundingClientRect();
                const hidden = bounds.top + padding - textRef.current!.getBoundingClientRect().top;
                const space = bounds.bottom - button.getBoundingClientRect().bottom;
                if (hidden > 0 && space > 0) scroll.scrollTop -= Math.min(hidden, space);
              }
            }}
          >
            {t(expanded ? 'conversation:collapse' : 'conversation:expand_full_message')}
            <Icon name="down" size={14} />
          </Button>
        </div>
      )}
    </>
  );
}

export function UserMessage({
  turnId,
  item,
  status,
}: {
  item: ItemView;
  turnId: string;
  status?: PendingUserMessage['status'];
}) {
  return (
    <article
      className="message user-message"
      aria-label={t('conversation:your_message')}
      data-prompt-id={item.clientId ?? item.id}
      data-submission-state={status}
      tabIndex={-1}
    >
      <div className="message-content">
        {item.questionReplies?.length && status && status !== 'submitting' ? (
          <>
            <MessageBody turnId={turnId} item={item} pending />
            <AnswerActions item={item} status={status} />
          </>
        ) : status === 'failed' || status === 'unknown' ? (
          <FailedMessageActions item={item} unknown={status === 'unknown'}>
            <MessageBody turnId={turnId} item={item} pending />
          </FailedMessageActions>
        ) : (
          <>
            <MessageBody turnId={turnId} item={item} pending={!!status && status !== 'submitted'} />
            {status && (
              <p className="submission-status" role="status">
                {t(`conversation:submission_${status}`)}
              </p>
            )}
          </>
        )}
      </div>
    </article>
  );
}

function DeferredImage({
  turnId,
  itemId,
  index,
}: {
  turnId: string;
  itemId: string;
  index: number;
}) {
  const { threadId, cache } = useImagePreview();
  const id = JSON.stringify([turnId, itemId, index]);
  const [data, setData] = useState(() => cache?.attachment(id));
  const [attempt, setAttempt] = useState(() => (!data && cache?.wasRevealed(id) ? 1 : 0));
  const [failed, setFailed] = useState(false);
  const label = t('common:image_number', { v0: index + 1 });
  useEffect(() => {
    if (!threadId || !attempt || data) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]);
    void api.threadItem(threadId, turnId, itemId, signal, index).then(
      (item) => {
        if (controller.signal.aborted) return;
        if (item.id === itemId && item.type === 'userMessage' && item.images?.[0]) {
          cache?.saveAttachment(id, item.images[0]);
          setData(item.images[0]);
        } else setFailed(true);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [attempt, threadId, turnId, itemId, index, cache, id, data]);
  if (data) return <AttachmentImage dataUrl={data} label={label} />;
  const loading = attempt > 0 && !failed;
  return (
    <button
      type="button"
      className="image-disclosure"
      disabled={loading}
      aria-busy={loading}
      onClick={() => {
        cache?.reveal(id);
        setFailed(false);
        setAttempt((n) => n + 1);
      }}
    >
      <ImageIcon size={16} aria-hidden="true" />
      <span>
        {label}
        {failed
          ? ' · ' + t('preview:retry_loading_image')
          : loading
            ? ' · ' + t('common:loading_2')
            : ''}
      </span>
    </button>
  );
}

function MessageBody({
  item,
  pending,
  turnId,
}: {
  item: ItemView;
  pending: boolean;
  turnId: string;
}) {
  const imageCount = item.images?.length || item.deferredImages || 0;
  const unavailableImages =
    (item.imageCount ?? 0) -
    imageCount -
    (item.localAttachmentPaths?.filter(isImagePath).length ?? 0);
  return (
    <>
      {item.questionReplies?.length ? (
        item.questionReplies.map((reply, index) => (
          <div className="user-question-reply" key={index}>
            <blockquote>
              <MarkdownContent text={reply.question} />
            </blockquote>
            <div className="user-text">
              <MarkdownContent text={reply.answer} />
            </div>
          </div>
        ))
      ) : (
        <UserMessageText text={item.text} />
      )}
      {item.attachments?.map((attachment) => (
        <MessageMedia key={attachment.id} item={attachment} pending={pending} />
      ))}
      {item.localAttachmentPaths?.map((path, index) => (
        <div key={index}>
          {isImagePath(path) ? <LocalFileLink path={path} /> : <LocalAttachment path={path} />}
        </div>
      ))}
      {!!imageCount && (
        <div className="message-images">
          {Array.from({ length: imageCount }, (_, index) => (
            <AttachmentHistory
              key={turnId + ':' + item.id + ':' + index}
              value={pending ? undefined : { turnId, itemId: item.id, index }}
            >
              {item.images?.[index] ? (
                <AttachmentImage
                  dataUrl={item.images[index]}
                  label={t(pending ? 'common:image_number' : 'conversation:sent_image', {
                    v0: index + 1,
                  })}
                />
              ) : (
                <DeferredImage turnId={turnId} itemId={item.id} index={index} />
              )}
            </AttachmentHistory>
          ))}
        </div>
      )}
      {unavailableImages > 0 && (
        <p className="subtle">
          {t('conversation:images_have_no_preview', {
            count: unavailableImages,
            v0: unavailableImages,
          })}
        </p>
      )}
      {item.error && <p className="inline-error">{displayMessage(item.error)}</p>}
    </>
  );
}
