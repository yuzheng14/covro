import { PageEnd, usePage } from './pages';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, Copy, ExternalLink, Files } from 'lucide-react';
import type { TeamFinalResult, TeamResult, TeamResultRevision } from '../../shared/teams';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { MarkdownContent } from '../components/MarkdownContent';
import { Button } from '../components/ui/button';
import { useCopyText } from '../hooks/useCopyText';
import { t } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { ResultAttachment } from './ResultAttachment';
import { BoardDialog } from './BoardDialog';

type Selection = {
  id: string;
  version: number;
  audience?: TeamResult['audience'];
  section?: 'handoffs' | 'forYou';
};
const OpenResult = createContext<(selection: Selection) => void>(() => {});

type ResultContent = {
  children?: (open: (row: TeamResult | TeamFinalResult, version?: number) => void) => ReactNode;
};

export function Results(props: TeamBoardProps & ResultContent) {
  const cards = props.team.results.filter((row) => row.audience === 'user');
  return <ResultList {...props} rows={cards} />;
}

export function ResultList({
  rows = [],
  section,
  children,
}: TeamBoardProps & ResultContent & { rows?: TeamResult[]; section?: 'handoffs' | 'forYou' }) {
  const show = useContext(OpenResult);
  if (!rows.length && !children) return null;
  const open = (row: TeamResult | TeamFinalResult, version = row.version) =>
    show(
      'resultId' in row
        ? { id: row.resultId, version: row.version, audience: 'user' }
        : { id: row.id, version, audience: row.audience, section },
    );
  const entries =
    !children &&
    rows
      .filter((row) => !row.finalVersion)
      .map((row) => (
        <button
          type="button"
          key={row.id}
          data-result-id={row.id}
          data-result-version={row.version}
          onClick={() => open(row)}
        >
          <strong>
            {row.title}
            <ChevronRight size={15} />
          </strong>
        </button>
      ));
  return (
    <>
      {children ? (
        children(open)
      ) : (
        <section className="tb-results">
          <h3>
            <Files size={16} aria-hidden />
            {t('teams:viewResults')}
          </h3>
          {rows.map(
            (row) =>
              row.finalVersion && (
                <button
                  type="button"
                  key={'final:' + row.id}
                  data-result-id={row.id}
                  data-result-version={row.finalVersion}
                  onClick={() => open(row, row.finalVersion)}
                >
                  <strong>
                    {t('teamFollowups:finalVersion', { version: row.finalVersion })} ·{' '}
                    {row.finalTitle}
                    <ChevronRight size={15} />
                  </strong>
                </button>
              ),
          )}
          {entries}
        </section>
      )}
    </>
  );
}

// Keep the modal alive when a read receipt moves its card to another
// page. The new reader revalidates the selected version before rendering.
export function ResultHost({
  team,
  onOpenSource,
  onCommand,
  children,
}: TeamBoardProps & { children: ReactNode }) {
  const origin = useRef<{ button: HTMLElement; top: number }>(undefined);
  const [selected, setSelected] = useState<Selection>();
  const openedVersion = useRef<number>(undefined);
  const [pinnedVersion, pin] = useState<number>();
  const receipts = useRef(new Map<number, ReturnType<TeamBoardProps['onCommand']>>());
  // A refresh unmounts the body while its new audience is checked. Keep
  // the acknowledgement in the reader so this cannot replay a write.
  function acknowledge(command: Parameters<TeamBoardProps['onCommand']>[0]) {
    if (command.type !== 'markRead') return onCommand(command);
    const { version } = command;
    const sent = receipts.current.get(version);
    if (sent) return sent;
    const attempt = onCommand(command);
    receipts.current.set(version, attempt);
    void attempt.catch(() => {
      if (receipts.current.get(version) === attempt) receipts.current.delete(version);
    });
    return attempt;
  }
  const section = selected?.section;
  const resultId = selected?.id ?? '';
  const latest = usePage('result', { resultId }, !!selected);
  const result = latest.data?.result;
  const [showHistory, expand] = useState(false);
  const expanded = showHistory || (!!selected && !!result && selected.version !== result.version);
  const older = usePage('history', { resultId, limit: 10 }, !!selected && expanded);
  const history = older.data?.items.filter((item) => section || item.audience === 'user') ?? [];
  const previous = selected?.version === result?.version ? pinnedVersion : selected?.version;
  const known = history.find((item) => item.version === previous);
  const old = usePage(
    'revision',
    { resultId, resultVersion: previous ?? 0 },
    !!result && !!previous && result.version !== previous && !known,
  );
  const finalVersion = result?.finalVersion;
  const revision = result?.version === selected?.version ? result : (known ?? old.data?.revision);
  if (
    old.data &&
    result &&
    old.data.revision.version !== result.version &&
    !known &&
    (section || old.data.revision.audience === 'user')
  )
    history.push(old.data.revision);
  const hidden =
    latest.missing ||
    old.missing ||
    (result && selected?.audience !== result.audience) ||
    (!section &&
      ((result && result.audience !== 'user') || (revision && revision.audience !== 'user')));
  useEffect(() => {
    if (selected && hidden) setSelected(undefined);
  }, [selected, hidden]);

  return (
    <OpenResult.Provider
      value={(selection) => {
        openedVersion.current = selection.version;
        const button = document.activeElement?.closest<HTMLElement>('[data-result-id]');
        origin.current = button ? { button, top: button.getBoundingClientRect().top } : undefined;
        receipts.current.clear();
        pin(undefined);
        expand(false);
        setSelected(selection);
      }}
    >
      {children}
      {selected && !hidden && (
        <BoardDialog
          title={revision?.title ?? label('forYou')}
          onClose={() => {
            setSelected(undefined);
            // Marking a result read can reorder the overview or move it to a closed root.
            const from = origin.current;
            requestAnimationFrame(() => {
              const selector = '[data-result-id="' + CSS.escape(selected.id) + '"]';
              const version = openedVersion.current ?? selected.version;
              const button =
                from?.button.isConnected &&
                from.button.matches(selector) &&
                (!from.button.dataset.resultVersion ||
                  from.button.dataset.resultVersion === String(version))
                  ? from.button
                  : (document.querySelector<HTMLElement>(
                      selector + '[data-result-version="' + version + '"]',
                    ) ?? document.querySelector<HTMLElement>(selector));
              if (!button) return;
              const panel = button.closest('dialog');
              if (panel && from) panel.scrollTop += button.getBoundingClientRect().top - from.top;
              button.focus({ preventScroll: true });
            });
          }}
        >
          <PageEnd page={latest} />
          <PageEnd page={old} />
          {result && revision && (
            <>
              <div className="tb-version">
                {!history.length && (
                  <span>
                    {revision.version === finalVersion && (
                      <strong>{label('finalResult')} · </strong>
                    )}
                    v{revision.version}
                  </span>
                )}
                {!expanded && (latest.data?.historyCount ?? 0) > history.length && (
                  <Button size="sm" variant="ghost" onClick={() => expand(true)}>
                    {label('olderVersions')}
                  </Button>
                )}
                <PageEnd page={older} />
                {expanded && history.length > 0 && (
                  <Select
                    value={String(revision.version)}
                    onValueChange={(value) => {
                      expand(true);
                      if (old.data) pin(old.data.revision.version);
                      setSelected({ ...selected, version: Number(value) });
                    }}
                  >
                    <SelectTrigger aria-label={label('versions')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[result, ...history].map((item) => (
                        <SelectItem key={item.version} value={String(item.version)}>
                          {item.version === finalVersion && label('finalResult') + ' · '}
                          {label(item.version === result.version ? 'latest' : 'revision', {
                            version: item.version,
                          })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <Revision
                key={revision.version}
                taskVersion={latest.data?.taskVersion}
                team={team}
                result={result}
                revision={revision}
                onCommand={acknowledge}
                onOpenSource={(source) => {
                  setSelected(undefined);
                  onOpenSource(source);
                }}
              />
            </>
          )}
        </BoardDialog>
      )}
    </OpenResult.Provider>
  );
}

function Revision({
  taskVersion,
  team,
  result,
  revision,
  onCommand,
  onOpenSource,
}: TeamBoardProps & { taskVersion?: number; result: TeamResult; revision: TeamResultRevision }) {
  const { copy, feedback } = useCopyText();
  const { summary, source, version, url } = revision;
  const available = canOpen(team, source);
  const link = available && url && URL.parse(url);
  const safeLink =
    link && ['https:', 'http:'].includes(link.protocol) && !link.username && !link.password;
  const [failed, setFailed] = useState(false);
  const sent = useRef(false);
  const requestKey = useRef<string>(undefined);
  const personal = result.audience === 'user' && revision.audience === 'user';
  const final = personal && result.finalVersion === version;
  const unread = personal && result.readVersion < version;
  const [changing, setChanging] = useState(false);
  const [changeFailed, setChangeFailed] = useState(false);
  const changeKey = useRef<string>(undefined);
  const resultId = result.id;
  const teamId = team.id;
  // Wait for a visible, mounted detail. A preview, hidden tab or abandoned render sends nothing.
  useEffect(() => {
    if (!unread || failed) return;

    let frame = 0;
    function schedule() {
      cancelAnimationFrame(frame);
      if (document.visibilityState !== 'visible' || sent.current) return;
      frame = requestAnimationFrame(async () => {
        if (document.visibilityState !== 'visible') return;
        sent.current = true;
        try {
          requestKey.current ??= crypto.randomUUID();
          await onCommand({
            type: 'markRead',
            teamId,
            resultId,
            version,
            requestKey: requestKey.current,
          });
        } catch {
          sent.current = false;
          setFailed(true);
        }
      });
    }
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [unread, failed, onCommand, teamId, resultId, version]);

  return (
    <div className="tb-revision">
      {final && (
        <strong className="tb-final">{t('teamFollowups:finalVersion', { version })}</strong>
      )}
      <div className="tb-summary">
        <MarkdownContent text={summary} webLinksOnly />
      </div>
      <div className="tb-copy">
        <Button variant="secondary" onClick={() => void copy(summary)}>
          {feedback === 'copied' ? <Check size={15} /> : <Copy size={15} />}
          {feedback === 'copied' ? t('common:copied') : label('copy')}
        </Button>
        {personal && !unread && <span role="status">{label('read')}</span>}
        {feedback === 'failed' && (
          <>
            <span role="alert">{t('preview:copy_failed_select_and_copy_the_source_manually')}</span>
            <textarea
              className="ui-input"
              aria-label={t('preview:source_2', { v0: 'Markdown' })}
              rows={4}
              readOnly
              value={summary}
              onFocus={(event) => event.currentTarget.select()}
            />
          </>
        )}
        {failed && unread && (
          <span role="alert">
            {label('unsynced')}{' '}
            <Button variant="ghost" size="sm" onClick={() => setFailed(false)}>
              {label('retry')}
            </Button>
          </span>
        )}
      </div>
      {personal && taskVersion && (
        <FinalChoice
          key={taskVersion}
          teamId={teamId}
          taskId={result.taskId}
          taskVersion={taskVersion}
          resultId={resultId}
          version={version}
          selected={final}
          onCommand={onCommand}
        />
      )}
      <div className="tb-sources">
        {safeLink && (
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} /> {link.host}
            {link.pathname === '/' ? '' : link.pathname}
          </a>
        )}
        {url && !safeLink && <span>{label('linkUnavailable')}</span>}
        <ResultAttachment revision={revision} available={available} />
        <Button variant="ghost" disabled={!available} onClick={() => onOpenSource(source)}>
          <ArrowUpRight size={16} />
          {available
            ? label(source.itemId || source.turnId ? 'original' : 'fromSession', {
                name: memberName(team, source.threadId),
              })
            : label('sourceUnavailable')}
        </Button>
      </div>
      {version === result.version && (
        <div className="tb-routing">
          <Button
            variant="ghost"
            size="sm"
            disabled={changing}
            onClick={async () => {
              if (changing) return;
              setChanging(true);
              setChangeFailed(false);
              try {
                changeKey.current ??= crypto.randomUUID();
                await onCommand({
                  type: 'setResultAudience',
                  teamId,
                  resultId,
                  expectedVersion: version,
                  audience: personal ? 'leader' : 'user',
                  requestKey: changeKey.current,
                });
              } catch {
                setChangeFailed(true);
                setChanging(false);
              }
            }}
          >
            {label(personal ? 'moveToTeam' : 'moveToInbox')}
          </Button>
          {changeFailed && <span role="alert">{label('routeFailed')}</span>}
        </div>
      )}
    </div>
  );
}

function FinalChoice({
  teamId,
  taskId,
  taskVersion,
  resultId,
  version,
  selected,
  onCommand,
}: Pick<TeamBoardProps, 'onCommand'> & {
  teamId: string;
  taskId: string;
  taskVersion: number;
  resultId: string;
  version: number;
  selected: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestKey = useRef<string>(undefined);
  async function choose() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    requestKey.current ??= crypto.randomUUID();
    try {
      await onCommand({
        type: 'updateTask',
        teamId,
        taskId,
        expectedVersion: taskVersion,
        requestKey: requestKey.current,
        finalResult: selected ? null : { resultId, version },
      });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  return (
    <div className="tb-routing tb-final-choice">
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void choose()}>
        {t(selected ? 'teamFollowups:unpinResult' : 'teamFollowups:pinResult')}
      </Button>
      {failed && <span role="alert">{label('routeFailed')}</span>}
    </div>
  );
}
