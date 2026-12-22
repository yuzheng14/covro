import { evidenceLink } from './task-plan';

export type ProgressLink = {
  url: string;
  kind: 'pull' | 'issues' | 'comment';
  number: string;
};

// Leave unknown targets as plain text. Only shorten a complete, recognizable
// GitHub URL, never a prefix of another address or the value of a redirect.
export function progressParts(text: string) {
  const parts: (string | ProgressLink)[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'\x60，。！？；、【】（）「」]+/gi)) {
    const raw = match[0];
    // Query values can themselves end in punctuation. Keep their exact bytes.
    const url = raw.includes('?') && !raw.includes('#') ? raw : raw.replace(/[.,;:!?)}\]]+$/, '');
    const link = evidenceLink(url);
    if (!link || link.host !== 'github.com' || url.includes('\\')) continue;
    const path = /^\/[\w.-]+\/[\w.-]+\/(pull|issues)\/(\d+)(\/files)?\/?$/.exec(link.pathname);
    if (!path) continue;
    const comment = /^#(?:issuecomment-\d+|discussion_r\d+|pullrequestreview-\d+)$/.test(link.hash);
    if ((link.hash && !comment) || (path[3] && (!comment || path[1] !== 'pull'))) continue;
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    parts.push({
      url,
      kind: comment ? 'comment' : path[1] === 'pull' ? 'pull' : 'issues',
      number: path[2]!,
    });
    cursor = match.index + url.length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
