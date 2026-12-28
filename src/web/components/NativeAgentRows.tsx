import { CircleCheck, CircleAlert, CircleDashed } from 'lucide-react';
import type { NativeAgentProgress } from '../../shared/native-agent-progress';
import { t } from '../i18n';
import { formatTurnDuration } from '../lib/turn-timing';

function statusLabel(status: NativeAgentProgress['status']) {
  switch (status) {
    case 'started':
      return t('conversation:agent_started');
    case 'running':
      return t('common:running');
    case 'completed':
      return t('common:completed');
    case 'errored':
      return t('common:failed');
    case 'interrupted':
      return t('common:interrupted');
    case 'pendingInit':
      return t('conversation:agent_pending');
    case 'shutdown':
      return t('conversation:agent_closed');
    case 'notFound':
      return t('conversation:agent_not_found');
    default:
      return t('common:result_unconfirmed');
  }
}

export function NativeAgentRows({ agents }: { agents: NativeAgentProgress[] }) {
  return (
    <ul className="native-agent-rows" aria-label={t('conversation:native_agents')}>
      {agents.map((agent) => {
        const duration = formatTurnDuration(agent.durationMs);
        const StatusIcon =
          agent.status === 'completed'
            ? CircleCheck
            : agent.status === 'errored'
              ? CircleAlert
              : CircleDashed;
        return (
          <li key={agent.agentThreadId} data-state={agent.status}>
            <StatusIcon size={16} aria-hidden />
            <div>
              <strong dir="auto" title={agent.agentThreadId}>
                {agent.agentPath || agent.agentThreadId}
              </strong>
              <span>{statusLabel(agent.status)}</span>
              {duration && <span>· {duration}</span>}
            </div>
            {(agent.result || agent.error) && <p dir="auto">{agent.result ?? agent.error}</p>}
          </li>
        );
      })}
    </ul>
  );
}
