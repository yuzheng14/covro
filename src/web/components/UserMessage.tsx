import { useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import type { ItemView, PendingUserMessage } from '../../shared/types';
import { isImagePath } from '../lib/local-images';
import { AttachmentImage } from './ImagePreview';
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
  item,
  status,
}: {
  item: ItemView;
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
            <MessageBody item={item} pending />
            <AnswerActions item={item} status={status} />
          </>
        ) : status === 'failed' || status === 'unknown' ? (
          <FailedMessageActions item={item} unknown={status === 'unknown'}>
            <MessageBody item={item} pending />
          </FailedMessageActions>
        ) : (
          <>
            <MessageBody item={item} pending={!!status && status !== 'submitted'} />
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

function MessageBody({ item, pending }: { item: ItemView; pending: boolean }) {
  const unavailableImages =
    (item.imageCount ?? 0) -
    (item.images?.length ?? 0) -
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
      {item.images && (
        <div className="message-images">
          {item.images.map((image, index) => (
            <AttachmentImage
              key={index}
              dataUrl={image}
              label={t(pending ? 'common:image_number' : 'conversation:sent_image', {
                v0: index + 1,
              })}
            />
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
