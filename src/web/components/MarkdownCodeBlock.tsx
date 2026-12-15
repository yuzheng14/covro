import { t } from '../i18n';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useScrollEdges } from './useScrollEdges';
import { Button } from './ui/button';
import { ControlHint } from './ControlHint';
import { Icon } from './Icon';
import { highlightCode, type HighlightToken } from '../lib/markdown-highlight';
import type { CodeLanguage } from '../lib/markdown-highlight-languages';

function renderCode(source: string, tokens: HighlightToken[]) {
  let cursor = 0;
  const result = tokens.flatMap(({ start, end, light, dark }) => {
    const gap = source.slice(cursor, start);
    cursor = end;
    return [
      gap,
      <span
        key={start}
        className="markdown-code-token"
        style={{ '--code-light': light, '--code-dark': dark } as CSSProperties}
      >
        {source.slice(start, end)}
      </span>,
    ];
  });
  return [...result, source.slice(cursor)];
}

export function MarkdownCodeBlock({
  className,
  source,
  language,
}: {
  className?: string;
  source: string;
  language?: CodeLanguage;
}) {
  const { scroller, left, right } = useScrollEdges<HTMLPreElement>();
  const copying = useRef(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [feedback, setFeedback] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [highlighted, setHighlighted] = useState<{
    source: string;
    language: CodeLanguage;
    tokens: HighlightToken[];
  }>();

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  useEffect(() => {
    if (!language || !source.trim()) return;
    let current = true;
    void highlightCode(source, language).then((tokens) => {
      if (current && tokens) setHighlighted({ source, language, tokens });
    });
    return () => {
      current = false;
    };
  }, [source, language]);

  const code = useMemo(
    () =>
      highlighted?.source === source && highlighted.language === language
        ? renderCode(source, highlighted.tokens)
        : source,
    [source, language, highlighted],
  );

  async function copy() {
    if (copying.current) return;
    copying.current = true;
    clearTimeout(resetTimer.current);
    setFeedback('idle');
    try {
      await navigator.clipboard.writeText(source);
      setFeedback('copied');
      resetTimer.current = setTimeout(() => setFeedback('idle'), 2000);
    } catch {
      // Clipboard access can be unavailable on HTTP or denied by the browser.
      setFeedback('failed');
    } finally {
      copying.current = false;
    }
  }

  return (
    <div className="markdown-code-block">
      <div className="markdown-code-toolbar">
        <span className={`code-copy-feedback code-copy-${feedback}`} role="status">
          {feedback === 'copied' && t('common:copied')}
          {feedback === 'failed' && t('preview:copy_failed_select_and_copy_the_code_manually')}
        </span>
        <ControlHint asChild content={t('preview:copy_code_block')}>
          <Button
            variant="ghost"
            size="icon"
            className="code-copy-button"
            aria-label={t('preview:copy_code_block')}
            onClick={() => void copy()}
          >
            <Icon name={feedback === 'copied' ? 'check' : 'copy'} size={16} />
          </Button>
        </ControlHint>
      </div>
      <pre
        ref={scroller}
        data-left={left || undefined}
        data-right={right || undefined}
        tabIndex={0}
        aria-label={t('preview:code_block')}
      >
        <code className={className}>{code}</code>
      </pre>
    </div>
  );
}
