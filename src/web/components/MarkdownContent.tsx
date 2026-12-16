import { t } from '../i18n';
import { Children, createContext, isValidElement, useContext } from 'react';
import { Globe } from 'lucide-react';
import Markdown, { defaultUrlTransform, type Components, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkFormulas } from '../lib/markdown-math';
import { MarkdownFormula } from './MarkdownFormula';
import {
  localLinkPath,
  localPreviewPath,
  localPreviewUrl,
  relativeToFile,
} from '../lib/local-files';
import { FilePath, LocalAttachment } from './FilePath';
import { useFilePreview } from './FilePreviewProvider';
import { isImagePath, localImagePath, localImageUrl } from '../lib/local-images';
import { LocalImage, RemoteImage, useImagePreview } from './ImagePreview';
import { ControlHint } from './ControlHint';
import { MarkdownTable } from './MarkdownTable';
import './markdown-reading.css';
import { MarkdownCodeBlock } from './MarkdownCodeBlock';
import { MermaidBlock } from './MermaidBlock';
import { isClosedCodeFence } from '../lib/markdown-fence';
import { codeLanguage } from '../lib/markdown-highlight-languages';
import { MAX_HIGHLIGHT_LENGTH } from '../lib/markdown-highlight';
import { parseVisualizationReference } from '../../shared/visualization';
import { VisualizationBlock } from './VisualizationBlock';

// Preserve the default protocol allowlist for ordinary links and remote images.
const transformUrl: UrlTransform = (url, key) =>
  (key === 'src' && localImagePath(url, true)) || (key === 'href' && localLinkPath(url))
    ? url
    : defaultUrlTransform(url);

const BaseFileContext = createContext<string | undefined>(undefined);
const ImageLinkContext = createContext(false);
const SourceContext = createContext({ text: '', streaming: false });

function browserCompletionTitle(source: string) {
  const quotedTitle =
    /^::browser-complete\{[ \t]*title[ \t]*=[ \t]*("(?:[^"\\\r\n]|\\.)*")[ \t]*\}$/.exec(
      source,
    )?.[1];
  if (!quotedTitle) return undefined;
  try {
    return (JSON.parse(quotedTitle) as string).trim();
  } catch {
    return undefined;
  }
}

// Stable renderer identities preserve table focus and image state while streaming.
const markdownComponents: Components = {
  span: ({ className, children }) =>
    className === 'markdown-formula' && typeof children === 'string' ? (
      <MarkdownFormula key={children} source={children} />
    ) : (
      <span className={className}>{children}</span>
    ),
  pre: function CodeBlock({ children, node }) {
    const { text, streaming } = useContext(SourceContext);
    const code = Children.toArray(children)[0];
    if (!isValidElement<{ className?: string; children?: string }>(code) || code.type !== 'code')
      return <pre>{children}</pre>;

    const { className, children: source = '' } = code.props;
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    if (className?.toLowerCase() === 'language-mermaid') {
      const fenced = text.slice(start, end);
      return <MermaidBlock source={source} pending={streaming && !isClosedCodeFence(fenced)} />;
    }
    const language = source.length <= MAX_HIGHLIGHT_LENGTH ? codeLanguage(className) : undefined;
    // During streaming a closing fence at EOF can still turn into an ordinary line.
    const ready =
      language &&
      (!streaming ||
        (start !== undefined &&
          end !== undefined &&
          /[\r\n]/.test(text.charAt(end)) &&
          isClosedCodeFence(text.slice(start, end))));
    return (
      <MarkdownCodeBlock
        className={className}
        source={source}
        language={ready ? language : undefined}
      />
    );
  },
  a: function FileLink({ children, href, title }) {
    const { threadId, open } = useImagePreview();
    const baseFile = useContext(BaseFileContext);
    const preview = useFilePreview();
    const filePath = href && localLinkPath(href);
    const imageThread = filePath && isImagePath(filePath) && threadId;
    if (filePath && (preview.threadId || imageThread)) {
      const path = relativeToFile(filePath, baseFile);
      const label =
        typeof children === 'string' && (children === filePath || children === href)
          ? filePath.split('/').filter(Boolean).at(-1) || children
          : children;
      const target = imageThread
        ? localImageUrl(imageThread, path)
        : preview.threadId && localPreviewPath(href)
          ? localPreviewUrl(preview.threadId, path)
          : undefined;
      return (
        <ImageLinkContext value={true}>
          <FilePath key={path} path={path} label={label}>
            {target && (
              <a
                href={target}
                className={imageThread ? 'local-image-link' : 'local-file-link'}
                title={title}
                onClick={(event) => {
                  event.preventDefault();
                  if (imageThread) {
                    const label =
                      typeof children === 'string'
                        ? children
                        : path.split('/').at(-1) || t('common:image');
                    open({ path, label });
                  } else
                    preview.open(
                      path,
                      event.currentTarget.closest('.file-preview-scroll')?.scrollTop,
                    );
                }}
              >
                {label}
              </a>
            )}
          </FilePath>
        </ImageLinkContext>
      );
    }
    return (
      <ImageLinkContext value={true}>
        <ControlHint asChild content={title}>
          <a href={href && defaultUrlTransform(href)} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        </ControlHint>
      </ImageLinkContext>
    );
  },
  img: function MarkdownImage({ src, alt, title }) {
    const linked = useContext(ImageLinkContext);
    const baseFile = useContext(BaseFileContext);
    const imagePath = typeof src === 'string' ? localImagePath(src, true) : undefined;
    const path = imagePath ? relativeToFile(imagePath, baseFile) : undefined;
    if (path) {
      // Some replies embed non-image attachments with image syntax. Do not
      // send a ZIP or other known non-image file to the thumbnail reader.
      if (!isImagePath(path) && /\.[^./]+$/.test(path)) {
        if (linked) return alt;
        return typeof src === 'string' && localPreviewPath(src) ? (
          <LocalAttachment key={path} path={path} label={alt || undefined} />
        ) : (
          <FilePath key={path} path={path} label={alt || undefined} />
        );
      }
      const image = (
        <LocalImage key={path} path={path} alt={alt} title={title} interactive={!linked} />
      );
      return linked ? (
        image
      ) : (
        <FilePath key={path} path={path}>
          {image}
        </FilePath>
      );
    }
    return (
      <RemoteImage
        key={String(src)}
        src={typeof src === 'string' ? src : ''}
        alt={alt}
        title={title}
        interactive={!linked}
      />
    );
  },
  table: ({ children }) => <MarkdownTable>{children}</MarkdownTable>,
};

const assistantMarkdownComponents: Components = {
  ...markdownComponents,
  p: function Paragraph({ node, ...props }) {
    const { text } = useContext(SourceContext);
    const { threadId } = useFilePreview();
    const { start, end } = node?.position ?? {};
    // Read the original standalone paragraph so Markdown in reference fields stays literal.
    const source =
      start?.column === 1 && start.offset !== undefined && end?.offset !== undefined
        ? text.slice(start.offset, end.offset)
        : '';
    const visualization = threadId ? parseVisualizationReference(source) : undefined;
    if (threadId && visualization)
      return (
        <VisualizationBlock
          key={`${threadId}:${visualization.path}`}
          threadId={threadId}
          reference={visualization}
        />
      );
    const title = browserCompletionTitle(source);
    if (!title) return <p {...props} />;
    return (
      <p className="browser-completion">
        <Globe size={16} strokeWidth={1.7} aria-hidden="true" />
        <span>{title}</span>
      </p>
    );
  },
};

export function MarkdownContent({
  text,
  baseFile,
  streaming = false,
  assistantMessage = false,
  externalBaseUrl,
}: {
  text: string;
  baseFile?: string;
  streaming?: boolean;
  assistantMessage?: boolean;
  externalBaseUrl?: string;
}) {
  return (
    <BaseFileContext value={baseFile}>
      <SourceContext value={{ text, streaming }}>
        <div className="markdown">
          <Markdown
            skipHtml
            remarkPlugins={[remarkGfm, remarkFormulas]}
            components={assistantMessage ? assistantMarkdownComponents : markdownComponents}
            urlTransform={
              externalBaseUrl
                ? (url) => {
                    const safe = defaultUrlTransform(url);
                    if (!safe) return '';
                    try {
                      return new URL(safe, externalBaseUrl).href;
                    } catch {
                      return '';
                    }
                  }
                : transformUrl
            }
          >
            {text}
          </Markdown>
        </div>
      </SourceContext>
    </BaseFileContext>
  );
}
