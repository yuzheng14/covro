import { useEffect, useId, useState } from 'react';
import {
  BadgeCheck,
  BriefcaseBusiness,
  ChevronDown,
  CircleDashed,
  Clock3,
  MessageSquare,
  RefreshCw,
  Server,
  Users,
} from 'lucide-react';
import type { EffectiveInstructions, InstructionLayer } from '../../shared/instructions';
import { request, workspaceReadTimeout } from '../lib/api';
import { t } from '../i18n';
import { Button } from '../components/ui/button';

const icons = { instance: Server, team: Users, role: BriefcaseBusiness, session: MessageSquare };

function Layer({ layer }: { layer: InstructionLayer }) {
  const { scope, teamName, teamId, role, enabled, version, isDefault } = layer;
  const Icon = icons[scope];
  const name = teamName || teamId;
  const label =
    scope === 'team'
      ? t('instructions:teamSource')
      : scope === 'role'
        ? t('instructions:roleSource')
        : t('instructions:' + scope);
  const content = enabled && layer.content.trim() ? layer.content : '';
  const context = scope === 'role' ? role : scope === 'team' ? name : undefined;
  const state = !content ? t(enabled ? 'instructions:empty' : 'instructions:disabled') : undefined;
  return (
    <details className="instruction-layer">
      <summary>
        <Icon size={16} aria-hidden />
        <span>{label}</span>
        <span className="instruction-context" dir="auto">
          {[context, state].filter(Boolean).join(' · ')}
        </span>
        <ChevronDown className="instruction-chevron" size={15} aria-hidden />
      </summary>
      <div className="instruction-detail">
        {content && (
          <div className="instruction-text" dir="auto">
            {content}
          </div>
        )}
        <span>
          {scope === 'role' && name && (
            <>
              <bdi>{name}</bdi> ·{' '}
            </>
          )}
          {isDefault && t('instructions:default') + ' · '}v{version}
        </span>
      </div>
    </details>
  );
}

// A save receipt proves persistence only. Only this session's effective
// snapshot can confirm that MCP has loaded the current combination of layers.
export function EffectiveLayers({
  path,
  threadId,
  version,
  offline,
}: {
  path: string;
  threadId: string;
  version?: number;
  offline: boolean;
}) {
  const heading = useId();
  const revision = useId();
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<EffectiveInstructions>();
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    function reload() {
      if (!document.hidden) setRefresh((n) => n + 1);
    }
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', reload);
    setLoading(true);
    void request<EffectiveInstructions>(
      path + '/effective',
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
    )
      .then((value) => {
        if (!controller.signal.aborted)
          setSnapshot(value.threadId === threadId ? value : undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSnapshot(undefined);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      window.removeEventListener('focus', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [offline, path, threadId, refresh]);
  const current = offline || loading ? undefined : snapshot;
  const stale =
    version !== undefined &&
    current?.layers.some((layer) => layer.scope === 'session' && layer.version !== version);
  const verified = current?.status === 'verified';
  const StatusIcon = verified ? BadgeCheck : current?.status === 'pending' ? Clock3 : CircleDashed;
  const status =
    loading && !offline
      ? t('common:checking')
      : current
        ? t('instructions:' + current.status)
        : t('instructions:unconfirmed');
  return (
    <section className="instruction-layers" aria-labelledby={heading}>
      <div className="instruction-heading">
        <strong id={heading}>{t('instructions:effective')}</strong>
        {current && (
          <Button
            variant="ghost"
            size="sm"
            className="instruction-verification"
            aria-expanded={expanded}
            aria-controls={revision}
            onClick={() => setExpanded(!expanded)}
            title={status}
            aria-label={status + ' · ' + t('instructions:revision')}
            data-verified={verified}
          >
            <StatusIcon size={14} aria-hidden />
            {current.status === 'unavailable' ? t('instructions:notVerified') : status}
            <ChevronDown className="instruction-chevron" size={13} aria-hidden />
          </Button>
        )}
        <span role="status" className={current ? 'sr-only' : ''}>
          {status}
        </span>
        <Button
          className="ui-button"
          size="icon"
          variant="ghost"
          aria-label={t('teamRoles:refresh')}
          disabled={offline || loading}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCw size={16} aria-hidden />
        </Button>
      </div>
      {current && (
        <div id={revision} className="instruction-revision" hidden={!expanded}>
          {current.status === 'unavailable' && <div>{status}</div>}
          <span>{t('instructions:revision')}</span> <code>{current.revision}</code>
        </div>
      )}
      {stale && <span>{t('instructions:updated')}</span>}
      {current && current.layers.length > 0 && (
        <div className="instruction-sources">
          {current.layers.map((layer) => (
            <Layer key={layer.scope + '-' + (layer.teamId ?? '')} layer={layer} />
          ))}
        </div>
      )}
    </section>
  );
}
