import { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { filePreviewFormat } from '../../shared/file-preview';
import { localImageType } from '../../shared/images';
import type { TeamResultRevision } from '../../shared/teams';
import { FilePreviewProvider, useFilePreview } from '../components/FilePreviewProvider';
import { ImagePreviewProvider, useImagePreview } from '../components/ImagePreview';
import { Button } from '../components/ui/button';
import { label } from './board';

export function ResultAttachment({
  revision,
  available,
}: {
  revision: TeamResultRevision;
  available: boolean;
}) {
  const { source, filePath, fileUnavailable } = revision;
  // A fresh media URL forces revalidation even if the browser buffered a previous visit.
  const [epoch] = useState(() => crypto.randomUUID?.() ?? String(Date.now()));
  if (fileUnavailable || (filePath && !available)) return <span>{label('fileUnavailable')}</span>;
  if (!filePath) return null;
  const image = !!localImageType(filePath);
  if (!image && !filePreviewFormat(filePath)) return <span>{label('unsupported')}</span>;
  return (
    <FilePreviewProvider
      key={JSON.stringify([source.threadId, filePath])}
      threadId={source.threadId}
      previewEpoch={epoch}
    >
      <ImagePreviewProvider threadId={source.threadId}>
        <PreviewButton path={filePath} image={image} />
      </ImagePreviewProvider>
    </FilePreviewProvider>
  );
}

function PreviewButton({ path, image }: { path: string; image: boolean }) {
  const file = useFilePreview();
  const viewer = useImagePreview();
  const name = path.split(/[\\/]/).at(-1)!;
  return (
    <Button
      variant="ghost"
      onClick={(event) =>
        image ? viewer.open({ path, label: name }, event.currentTarget) : file.open(path)
      }
    >
      <Paperclip size={15} />
      {name}
    </Button>
  );
}
