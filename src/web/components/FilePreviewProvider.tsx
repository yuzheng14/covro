import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { filePreviewFormat } from '../../shared/file-preview';
import { FilePreview } from './FilePreview';
import { AttachmentPreview, MediaPreview, type MediaSource } from './MediaPreview';
import { DiffPreview, type DiffPreviewTarget } from './DiffPreview';

const PreviewContext = createContext<{
  threadId?: string;
  cwd?: string;
  open: (path: string) => void;
  openAttachment: (source: MediaSource) => void;
  releaseAttachment: (url: string) => void;
  closeMedia: () => void;
  openDiff: (target: DiffPreviewTarget) => void;
}>({
  open: () => {},
  openAttachment: () => {},
  releaseAttachment: () => {},
  closeMedia: () => {},
  openDiff: () => {},
});
export const useFilePreview = () => useContext(PreviewContext);
export const useDiffPreview = () => useContext(PreviewContext).openDiff;

export function FilePreviewProvider({
  threadId,
  cwd,
  previewEpoch,
  getHistoryCursor,
  children,
}: {
  threadId?: string;
  cwd?: string;
  previewEpoch?: string;
  getHistoryCursor?: (targetId: string) => string | undefined;
  children: ReactNode;
}) {
  const [target, setTarget] = useState<
    | { threadId?: string; kind: 'attachment'; source: MediaSource }
    | ({ threadId: string } & (
        { kind: 'file' | 'media'; path: string } | { kind: 'diff'; diff: DiffPreviewTarget }
      ))
  >();
  useEffect(() => setTarget(undefined), [threadId]);
  const close = useCallback(() => setTarget(undefined), []);
  const releaseAttachment = useCallback(
    (url: string) =>
      setTarget((current) =>
        current?.kind === 'attachment' && current.source.url === url ? undefined : current,
      ),
    [],
  );
  const context = useMemo(
    () => ({
      threadId,
      cwd,
      open: (path: string) => {
        if (!threadId) return;
        const format = filePreviewFormat(path);
        const kind = format === 'audio' || format === 'video' ? 'media' : 'file';
        setTarget({ threadId, kind, path });
      },
      openAttachment: (source: MediaSource) => setTarget({ threadId, kind: 'attachment', source }),
      releaseAttachment,
      closeMedia: () =>
        setTarget((current) =>
          current?.kind === 'media' || current?.kind === 'attachment' ? undefined : current,
        ),
      openDiff: (diff: DiffPreviewTarget) => {
        if (threadId)
          setTarget({
            threadId,
            kind: 'diff',
            diff: { ...diff, cursor: getHistoryCursor?.(diff.id) },
          });
      },
    }),
    [threadId, cwd, getHistoryCursor, releaseAttachment],
  );
  const Preview = target?.kind === 'media' ? MediaPreview : FilePreview;
  return (
    <PreviewContext value={context}>
      {children}
      {target &&
        target.threadId === threadId &&
        (target.kind === 'attachment' ? (
          <AttachmentPreview key={target.source.url} {...target.source} onClose={close} />
        ) : target.kind !== 'diff' ? (
          <Preview
            key={`${previewEpoch}:${threadId}:${target.path}`}
            threadId={target.threadId}
            path={target.path}
            previewEpoch={previewEpoch}
            onClose={close}
          />
        ) : (
          <DiffPreview
            key={`${threadId}:${target.diff.id}`}
            threadId={target.threadId}
            target={target.diff}
            onClose={close}
          />
        ))}
    </PreviewContext>
  );
}
