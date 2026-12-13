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
import { VideoPreview } from './VideoPreview';
import { DiffPreview, type DiffPreviewTarget } from './DiffPreview';

const PreviewContext = createContext<{
  threadId?: string;
  cwd?: string;
  open: (path: string) => void;
  openDiff: (target: DiffPreviewTarget) => void;
}>({ open: () => {}, openDiff: () => {} });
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
    { threadId: string } & (
      { kind: 'file'; path: string } | { kind: 'diff'; diff: DiffPreviewTarget }
    )
  >();
  useEffect(() => setTarget(undefined), [threadId]);
  const close = useCallback(() => setTarget(undefined), []);
  const context = useMemo(
    () => ({
      threadId,
      cwd,
      open: (path: string) => {
        if (threadId) setTarget({ threadId, kind: 'file', path });
      },
      openDiff: (diff: DiffPreviewTarget) => {
        if (threadId)
          setTarget({
            threadId,
            kind: 'diff',
            diff: { ...diff, cursor: getHistoryCursor?.(diff.id) },
          });
      },
    }),
    [threadId, cwd, getHistoryCursor],
  );
  const Preview =
    target?.kind === 'file' && filePreviewFormat(target.path) === 'video'
      ? VideoPreview
      : FilePreview;
  return (
    <PreviewContext value={context}>
      {children}
      {target &&
        target.threadId === threadId &&
        (target.kind === 'file' ? (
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
