import { Check, Copy, ExternalLink } from 'lucide-react';
import { useCopyText } from '../hooks/useCopyText';
import { t } from '../i18n';
import { label } from './board';
import { progressParts, type ProgressLink } from './task-progress';

function Link({ link }: { link: ProgressLink }) {
  const { copy, feedback } = useCopyText();
  const { url, kind, number } = link;
  const name =
    kind === 'comment'
      ? label('githubComment', { number })
      : (kind === 'pull' ? 'PR #' : '#') + number;
  const action = feedback === 'copied' ? t('common:copied') : label('copyLink', { name });
  return (
    <span className="td-link">
      <a href={url} target="_blank" rel="noopener noreferrer" title={url}>
        {name}
        <ExternalLink size={13} aria-hidden />
      </a>
      <button type="button" aria-label={action} title={action} onClick={() => void copy(url)}>
        {feedback === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </button>
      {feedback === 'failed' && (
        <span role="alert">
          {label('copyFailed')} {url}
        </span>
      )}
    </span>
  );
}

export function TaskProgress({ text }: { text: string }) {
  return (
    <p className="tb-next">
      {progressParts(text).map((part, i) =>
        typeof part === 'string' ? part : <Link key={i + part.url} link={part} />,
      )}
    </p>
  );
}
