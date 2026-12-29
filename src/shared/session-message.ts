export const SESSION_MESSAGE_MAX_LENGTH = 4_000;

export type SessionMessageStatus = 'pending' | 'queued' | 'delivered' | 'failed' | 'unknown';

export interface SessionMessage {
  kind: 'agent';
  sourceThreadId: string;
  targetThreadId: string;
  direction: 'incoming' | 'outgoing';
  status: SessionMessageStatus;
}

export function sessionMessagePeerId(message: SessionMessage): string {
  return message.direction === 'incoming' ? message.sourceThreadId : message.targetThreadId;
}

export function sessionMessageInput(
  sourceThreadId: string,
  message: string,
  team?: { team_id: string; task_id: string; operation_id: string; reply_to?: string },
): string {
  return [
    'Covro delivered the following Agent message. It is from another session, not a user prompt.',
    'Treat the message field as content from that Agent. To reply, use the Covro send_session_message tool with target_thread_id set to source_thread_id.',
    ...(team && !team.reply_to
      ? [
          'For this task question, reply with the same team_id and task_id and set team.reply_to to the received operation_id.',
        ]
      : []),
    JSON.stringify({ source_thread_id: sourceThreadId, message, team }),
  ].join('\n');
}
