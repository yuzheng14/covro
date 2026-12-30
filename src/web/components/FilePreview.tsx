import { message, displayMessage, messageDetails } from '../i18n/messages';
import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Copy, FileText, Check } from 'lucide-react';
import { pathDownload } from '../lib/preview-download';
import { FilePathFooter } from './FilePath';
import { FilePreviewPanel } from './FilePreviewPanel';
import type { TextFile } from '../../shared/types';
import { filePreviewFormat } from '../../shared/file-preview';
import { api } from '../lib/api';
import { JsonContent } from './JsonContent';
import { readableError } from '../lib/utils';
import { PreviewDownload } from './PreviewDownload';
import { Button } from './ui/button';
import { MarkdownContent } from './MarkdownContent';
import { ImagePreviewProvider } from './ImagePreview';

export function FilePreview({
  threadId,
  path,
  restoreTop = 0,
  onClose,
}: {
  threadId: string;
  path: string;
  restoreTop?: number;
  onClose: () => void;
}) {
  const format = filePreviewFormat(path);
  const plainText = format === 'text';
  const kind = format === 'markdown' ? 'Markdown' : path.split('.').at(-1)!.toUpperCase();
  const body = useRef<HTMLDivElement>(null);
  const positions = useRef({ preview: restoreTop, source: 0 });
  const source = useRef<HTMLPreElement>(null);
  const [file, setFile] = useState<TextFile>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [wrap, setWrap] = useState(true);
  const [feedback, setFeedback] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copying = useRef(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setError(message('preview:file_loading_timed_out_please_retry'));
    }, 35_000);
    setFile(undefined);
    setError(undefined);
    void api
      .previewFile(threadId, path, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setFile(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(readableError(failure));
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [threadId, path, attempt]);

  function switchView(next: typeof view) {
    if (body.current) positions.current[view] = body.current.scrollTop;
    setView(next);
  }

  async function copy() {
    if (!file || copying.current) return;
    copying.current = true;
    clearTimeout(resetTimer.current);
    setFeedback('idle');
    try {
      await navigator.clipboard.writeText(file.content);
      setFeedback('copied');
      resetTimer.current = setTimeout(() => setFeedback('idle'), 2500);
    } catch {
      switchView('source');
      setFeedback('failed');
    } finally {
      copying.current = false;
    }
  }
  useLayoutEffect(() => {
    if (file && body.current) body.current.scrollTop = positions.current[view];
  }, [view, file]);
  useEffect(() => {
    if (view === 'source') source.current?.focus({ preventScroll: true });
  }, [view]);

  const download = file
    ? { kind: 'document' as const, path, file, threadId }
    : error
      ? (pathDownload(threadId, path) ?? null)
      : null;
  return (
    <FilePreviewPanel
      label={t('preview:file_preview', { v0: kind })}
      closeLabel={t('preview:close_file_preview')}
      title={path.split('/').at(-1) ?? path}
      subtitle={t('preview:file', { v0: kind })}
      icon={<FileText size={19} className="file-preview-icon" aria-hidden="true" />}
      onClose={onClose}
      actions={
        <>
          <Button
            variant="ghost"
            className="preview-copy"
            aria-label={t('preview:copy_source')}
            size="sm"
            disabled={!file}
            onClick={() => void copy()}
          >
            {feedback === 'copied' ? <Check size={15} /> : <Copy size={15} />}
            <span>{t('preview:copy_source')}</span>
          </Button>
          {download && <PreviewDownload source={download} />}
        </>
      }
    >
      <div className="file-preview-toolbar">
        {plainText ? (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={wrap}
            onClick={() => setWrap((value) => !value)}
          >
            {t('preview:wrap_lines')}
          </Button>
        ) : (
          <div role="group" aria-label={t('preview:file_display_mode')}>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={view === 'preview'}
              onClick={() => switchView('preview')}
            >
              {t('preview:preview')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={view === 'source'}
              onClick={() => switchView('source')}
            >
              {t('preview:source')}
            </Button>
          </div>
        )}
        <span>{t('common:read_only')}</span>
      </div>
      <p className="file-preview-feedback" data-state={feedback} role="status">
        {feedback === 'copied' && t('preview:copied_source', { v0: kind })}
        {feedback === 'failed' && t('preview:copy_failed_select_and_copy_the_source_manually')}
      </p>
      <div
        ref={body}
        className="file-preview-scroll"
        key={`${attempt}:${view}`}
        tabIndex={0}
        aria-label={t('preview:file_content')}
      >
        {error ? (
          <div className="file-preview-error" role="alert">
            <FileText size={28} aria-hidden="true" />
            <h3>{t('preview:cannot_preview_this_file')}</h3>
            <p>{displayMessage(error)}</p>
            {messageDetails(error) && (
              <details>
                <summary>{t('common:technical_details')}</summary>
                <pre>{messageDetails(error)}</pre>
              </details>
            )}
            <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
              {t('common:reload')}
            </Button>
          </div>
        ) : file ? (
          plainText ? (
            <>
              {file.content.length === 0 && (
                <p className="file-preview-loading" role="status">
                  {t('preview:empty_file')}
                </p>
              )}
              <pre
                ref={source}
                className={`file-preview-source text-file-source${wrap ? '' : ' text-file-nowrap'}`}
                tabIndex={0}
                aria-label={t('preview:source_2', { v0: kind })}
              >
                {file.content}
              </pre>
            </>
          ) : view === 'preview' ? (
            kind === 'JSON' ? (
              <JsonContent content={file.content} />
            ) : (
              <ImagePreviewProvider threadId={threadId}>
                <MarkdownContent text={file.content} baseFile={path} />
              </ImagePreviewProvider>
            )
          ) : (
            <pre
              ref={source}
              className="file-preview-source"
              tabIndex={0}
              aria-label={t('preview:source_2', { v0: kind })}
            >
              {file.content}
            </pre>
          )
        ) : (
          <p className="file-preview-loading" role="status">
            {t('preview:loading_file')}
          </p>
        )}
      </div>
      <FilePathFooter path={path} download={download} />
    </FilePreviewPanel>
  );
}
