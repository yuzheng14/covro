// Only the documented output hint is recognized. The path is a literal filename,
// never a URL, Markdown destination or permission grant.
export function parseFileCitation(source: string): string | undefined {
  const match =
    /^:codex-file-citation\{[ \t]*(?:(purpose[ \t]*=[ \t]*"output")[ \t]+)?path[ \t]*=[ \t]*("(?:[^"\\\r\n]|\\.)*")(?:[ \t]+(purpose[ \t]*=[ \t]*"output"))?[ \t]*\}$/.exec(
      source,
    );
  if (!match?.[2] || (match[1] && match[3])) return;
  try {
    const path = JSON.parse(match[2]) as string;
    if (
      !path ||
      path.length > 4096 ||
      path !== path.trim() ||
      /^(?:\/\/|\\)|[\\/]$|(?:^|[\\/])\.{1,2}$/.test(path) ||
      (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/](?![\\/])/i.test(path)) ||
      /[\uD800-\uDFFF\uFFFD]/u.test(path) ||
      [...path].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    )
      return;
    return path;
  } catch {
    return;
  }
}
