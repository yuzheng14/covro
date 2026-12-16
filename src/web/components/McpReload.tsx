import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { SystemInfo } from '../../shared/types';
import { formatDate, t } from '../i18n';
import { api } from '../lib/api';
import { compatibilityConfirmationRequired } from '../lib/compatibility';
import { reloadError, reloadReceipt, serverLabels } from '../lib/mcp-reload';
import { Button } from './ui/button';
import './mcp-reload.css';

interface Props {
  visible: boolean;
  threadId?: string;
  system?: SystemInfo;
  offline?: boolean;
}

type Receipt = ReturnType<typeof reloadReceipt> & {
  threadId?: string;
  codexEpoch?: string;
  received: Date;
};

function unavailableReason(offline?: boolean, system?: SystemInfo) {
  if (offline) return t('workspace:available_when_the_connection_recovers');
  if (!system?.ready) return t('errors:CODEX_UNAVAILABLE');
  if (compatibilityConfirmationRequired(system))
    return t('errors:COMPATIBILITY_CONFIRMATION_REQUIRED');
}

export function McpReload({ visible, threadId, system, offline }: Props) {
  // Stay mounted across settings navigation. Never attribute a late reply to another session.
  const [pending, setPending] = useState(false);
  const [last, setLast] = useState<Receipt>();
  if (!visible) return null;
  const codexEpoch = system?.codexEpoch;
  const receipt = last?.threadId === threadId && last?.codexEpoch === codexEpoch ? last : undefined;
  const unavailable = unavailableReason(offline, system);
  async function reload() {
    if (pending || unavailable) return;
    setPending(true);
    setLast(undefined);
    try {
      const result = reloadReceipt(await api.reloadMcp(threadId), threadId);
      setLast({ ...result, threadId, codexEpoch, received: new Date() });
    } catch (error) {
      setLast({
        message: reloadError(error),
        servers: [],
        threadId,
        codexEpoch,
        received: new Date(),
      });
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="mcp-reload" aria-label={t('settings:mcp_title')}>
      <p id="mcp-scope">{t('settings:mcp_scope')}</p>
      <Button
        aria-describedby="mcp-scope"
        aria-disabled={pending || Boolean(unavailable)}
        onClick={() => void reload()}
      >
        <RefreshCw size={16} aria-hidden="true" />
        {t('settings:mcp_action')}
      </Button>
      <div role="status" aria-atomic="true">
        {pending && <p>{t('settings:mcp_pending')}</p>}
        {unavailable && <p>{unavailable}</p>}
        {receipt && (
          <>
            <strong data-attention={receipt.message !== 'settings:mcp_reloaded'}>
              {t(receipt.message)}
            </strong>
            <time dateTime={receipt.received.toISOString()}>
              {formatDate(receipt.received, { dateStyle: 'short', timeStyle: 'medium' })}
            </time>
            {receipt.servers.length > 0 && (
              <>
                <h4>{t('settings:mcp_session')}</h4>
                <dl>
                  {receipt.servers.map(({ name, status }, index) => (
                    <div key={index}>
                      <dt>{name ?? t('settings:mcp_hidden_name')}</dt>
                      <dd data-state={status}>{t(serverLabels[status])}</dd>
                    </div>
                  ))}
                </dl>
                <p>{t('settings:mcp_auth')}</p>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
