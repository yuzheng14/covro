import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, Copy, ExternalLink, Files } from 'lucide-react';
import type { TeamResult, TeamResultRevision, TeamTask } from '../../shared/teams';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Button } from '../components/ui/button';
import { useCopyText } from '../hooks/useCopyText';
import { t } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { ResultAttachment } from './ResultAttachment';
import { BoardDialog } from './BoardDialog';

type Selection = { id: string; version: number };

type ResultContent = { children?: (open: (row: TeamResult) => void) => ReactNode };

export function Results(props: TeamBoardProps & ResultContent) {
  const cards = props.team.results.filter((row) => row.audience === 'user');
  const unread = cards.filter((row) => row.readVersion < row.version);
  const seen = cards.filter((row) => row.readVersion >= row.version);
  return <ResultList {...props} rows={[...unread, ...seen]} />;
}

export function TaskResults({ task, ...props }: TeamBoardProps & { task: TeamTask }) {
  const rows = props.team.results.filter((row) => row.taskId === task.id);
  return (
    <>
      <ResultList
        {...props}
        rows={rows.filter((row) => row.audience === 'user')}
        section="forYou"
      />
      <ResultList
        {...props}
        rows={rows.filter((row) => row.audience !== 'user')}
        section="handoffs"
      />
    </>
  );
}

function ResultList({
  team,
  onOpenSource,
  onCommand,
  rows,
  section,
  children,
}: TeamBoardProps & ResultContent & { rows: TeamResult[]; section?: 'handoffs' | 'forYou' }) {
  const [selected, setSelected] = useState<Selection>();
  const result = rows.find((row) => row.id === selected?.id);
  // Mixed revision histories stay accessible only in the owning task.
  const history = result?.history.filter((item) => section || item.audience === 'user') ?? [];
  const revision =
    result?.version === selected?.version
      ? result
      : history.find((r) => r.version === selected?.version);
  // A reclassification or removal closes the reader. Do not reopen it if the item returns.
  useEffect(() => {
    if (selected && !revision) setSelected(undefined);
  }, [selected, revision]);
  if (!rows.length && !children) return null;
  const open = (row: TeamResult) => setSelected({ id: row.id, version: row.version });
  const entries =
    !children &&
    rows.map((row) => (
      <button type="button" key={row.id} onClick={() => open(row)}>
        <strong>
          {row.title}{' '}
          {section !== 'handoffs' && row.version > row.readVersion && <span>{label('new')}</span>}{' '}
          <ChevronRight size={15} />
        </strong>
        {!section && (
          <span className="tb-snippet">{row.summary.trim().split('\n', 1)[0]?.slice(0, 160)}</span>
        )}
      </button>
    ));
  return (
    <>
      {children ? (
        children(open)
      ) : section ? (
        <details className="tb-handoffs" data-section={section}>
          <summary>{label(section, { count: rows.length })}</summary>
          {entries}
        </details>
      ) : (
        <section className="tb-results">
          <h3>
            <Files size={16} />
            {label('forYou')}
          </h3>
          {entries}
        </section>
      )}
      {result && revision && (
        <BoardDialog title={revision.title} onClose={() => setSelected(undefined)}>
          <div className="tb-version">
            <span>{team.tasks.find((task) => task.id === result.taskId)?.title}</span>
            {history.length > 0 && (
              <Select
                value={String(revision.version)}
                onValueChange={(value) => setSelected({ id: result.id, version: Number(value) })}
              >
                <SelectTrigger aria-label={label('versions')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[result, ...history].map((item) => (
                    <SelectItem key={item.version} value={String(item.version)}>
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
            team={team}
            result={result}
            revision={revision}
            onCommand={onCommand}
            onOpenSource={(source) => {
              setSelected(undefined);
              onOpenSource(source);
            }}
          />
        </BoardDialog>
      )}
    </>
  );
}

function Revision({
  team,
  result,
  revision,
  onCommand,
  onOpenSource,
}: TeamBoardProps & { result: TeamResult; revision: TeamResultRevision }) {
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
      <div className="tb-summary">{summary}</div>
      <div className="tb-copy">
        <Button variant="secondary" onClick={() => void copy(summary)}>
          {feedback === 'copied' ? <Check size={15} /> : <Copy size={15} />}
          {feedback === 'copied' ? t('common:copied') : label('copy')}
        </Button>
        {personal && !unread && <span role="status">{label('read')}</span>}
        {feedback === 'failed' && <span role="alert">{label('copyFailed')}</span>}
        {failed && unread && (
          <span role="alert">
            {label('unsynced')}{' '}
            <Button variant="ghost" size="sm" onClick={() => setFailed(false)}>
              {label('retry')}
            </Button>
          </span>
        )}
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
    </div>
  );
}
