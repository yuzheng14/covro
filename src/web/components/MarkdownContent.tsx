import { t } from '../i18n';
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useState,
  type ReactNode,
} from 'react';
import { File, Globe, Image as ImageIcon } from 'lucide-react';
import Markdown, { defaultUrlTransform, type Components, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkAssistantReferences } from '../lib/markdown-assistant-references';
import { parseFileCitation } from '../lib/markdown-file-citation';
import { parseAutomationReference } from '../lib/genui';
import { AutomationCard } from './AutomationCard';
import { remarkFormulas } from '../lib/markdown-math';
import { MarkdownFormula } from './MarkdownFormula';
import {
  canPreviewFile,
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
const SourceContext = createContext({
  text: '',
  streaming: false,
  assistantMessage: false,
  messageKey: '',
});

// Only cross-origin HTTPS thumbnails bypass the gateway disclosure. Keep
// relative paths, local files and same-origin endpoints behind a click.
function externalImage(src: unknown) {
  if (typeof src !== 'string' || !/^(?:https:)?\/\//i.test(src)) return false;
  try {
    const url = new URL(src, window.location.href);
    return url.protocol === 'https:' && url.origin !== window.location.origin;
  } catch {
    return false;
  }
}

function ReplyImageDisclosure({
  src,
  label,
  children,
}: {
  src: string;
  label?: string;
  children: ReactNode;
}) {
  const { cache } = useImagePreview();
  const { messageKey } = useContext(SourceContext);
  const id = JSON.stringify(['reply', messageKey, src]);
  const [visible, setVisible] = useState(() => cache?.wasRevealed(id) ?? false);
  if (visible) return children;
  return (
    <button
      className="image-disclosure"
      type="button"
      onClick={() => {
        cache?.reveal(id);
        setVisible(true);
      }}
    >
      <ImageIcon size={16} aria-hidden="true" />
      <span>{label || t('common:image')}</span>
    </button>
  );
}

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

export function LocalFileLink({
  path,
  label,
  title,
}: {
  path: string;
  label?: ReactNode;
  title?: string;
}) {
  const image = useImagePreview();
  const preview = useFilePreview();
  const imageThread = isImagePath(path) && image.threadId;
  const target = imageThread
    ? localImageUrl(imageThread, path)
    : preview.threadId && canPreviewFile(path)
      ? localPreviewUrl(preview.threadId, path)
      : undefined;
  const name = path.split(/[\\/]/).at(-1);
  return (
    <FilePath path={path} label={label}>
      {target && (
        <a
          href={target}
          className={imageThread ? 'local-image-link' : 'local-file-link'}
          title={title}
          onClick={(event) => {
            event.preventDefault();
            if (imageThread) {
              image.open(
                {
                  path,
                  label: typeof label === 'string' ? label : name || t('common:image'),
                },
                event.currentTarget,
              );
            } else {
              preview.open(path, event.currentTarget.closest('.file-preview-scroll')?.scrollTop);
            }
          }}
        >
          {label ?? (
            <>
              <File size={15} aria-hidden="true" />
              {name}
            </>
          )}
        </a>
      )}
    </FilePath>
  );
}

// Stable renderer identities preserve table focus and image state while streaming.
const markdownComponents: Components = {
  span: function Inline({ className, children }) {
    const linked = useContext(ImageLinkContext);
    if (className === 'genui' && typeof children === 'string') {
      const id = !linked && parseAutomationReference(children);
      return id ? <AutomationCard key={id} automationId={id} /> : children;
    }
    if (className === 'file-citation' && typeof children === 'string') {
      const path = !linked && parseFileCitation(children);
      return path ? <LocalFileLink key={path} path={path} /> : children;
    }
    return className === 'markdown-formula' && typeof children === 'string' ? (
      <MarkdownFormula key={children} source={children} />
    ) : (
      <span className={className}>{children}</span>
    );
  },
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
  a: function FileLink({ children, href, title, node }) {
    const { assistantMessage } = useContext(SourceContext);
    // A linked thumbnail must never put a disclosure button inside a link.
    const thumbnail = node?.children.find(
      (child) =>
        child.type === 'element' && child.tagName === 'img' && !externalImage(child.properties.src),
    );
    const wrap = (content: ReactNode) =>
      assistantMessage && thumbnail?.type === 'element' ? (
        <ReplyImageDisclosure
          key={String(thumbnail.properties.src)}
          src={String(thumbnail.properties.src)}
          label={String(thumbnail.properties.alt || '')}
        >
          {content}
        </ReplyImageDisclosure>
      ) : (
        content
      );
    const { threadId } = useImagePreview();
    const baseFile = useContext(BaseFileContext);
    const preview = useFilePreview();
    const filePath = href && localLinkPath(href);
    if (filePath && (preview.threadId || (isImagePath(filePath) && threadId))) {
      const path = relativeToFile(filePath, baseFile);
      const label =
        typeof children === 'string' && (children === filePath || children === href)
          ? filePath.split('/').filter(Boolean).at(-1) || children
          : children;
      return wrap(
        <ImageLinkContext value={true}>
          <LocalFileLink key={path} path={path} label={label} title={title} />
        </ImageLinkContext>,
      );
    }
    return wrap(
      <ImageLinkContext value={true}>
        <ControlHint asChild content={title}>
          <a href={href && defaultUrlTransform(href)} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        </ControlHint>
      </ImageLinkContext>,
    );
  },
  img: function MarkdownImage({ src, alt, title }) {
    const linked = useContext(ImageLinkContext);
    const baseFile = useContext(BaseFileContext);
    const { assistantMessage } = useContext(SourceContext);
    const wrap = (content: ReactNode) =>
      assistantMessage && !linked && src && !externalImage(src) ? (
        <ReplyImageDisclosure key={String(src)} src={String(src)} label={alt}>
          {content}
        </ReplyImageDisclosure>
      ) : (
        content
      );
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
      return linked
        ? image
        : wrap(
            <FilePath key={path} path={path}>
              {image}
            </FilePath>,
          );
    }
    return wrap(
      <RemoteImage
        key={String(src)}
        src={typeof src === 'string' ? src : ''}
        alt={alt}
        title={title}
        interactive={!linked}
      />,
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

// A shared result may come from a different session. Keep attachments behind
// their own source checks and never load embedded resources when reading it.
const webLinkComponents: Components = { ...markdownComponents, img: ({ alt }) => alt || null };
const webLink: UrlTransform = (url, key) => {
  if (key !== 'href') return;
  const target = URL.parse(defaultUrlTransform(url));
  if (
    target &&
    ['http:', 'https:'].includes(target.protocol) &&
    !target.username &&
    !target.password
  )
    return target.href;
};

export function MarkdownContent({
  text,
  webLinksOnly = false,
  baseFile,
  streaming = false,
  assistantMessage = false,
  messageKey = '',
  externalBaseUrl,
}: {
  text: string;
  webLinksOnly?: boolean;
  baseFile?: string;
  streaming?: boolean;
  assistantMessage?: boolean;
  messageKey?: string;
  externalBaseUrl?: string;
}) {
  return (
    <BaseFileContext value={baseFile}>
      <SourceContext value={{ text, streaming, assistantMessage, messageKey }}>
        <div className="markdown">
          <Markdown
            skipHtml
            remarkPlugins={
              assistantMessage
                ? [remarkGfm, remarkFormulas, remarkAssistantReferences]
                : [remarkGfm, remarkFormulas]
            }
            components={
              webLinksOnly
                ? webLinkComponents
                : assistantMessage
                  ? assistantMarkdownComponents
                  : markdownComponents
            }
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
                : webLinksOnly
                  ? webLink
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
