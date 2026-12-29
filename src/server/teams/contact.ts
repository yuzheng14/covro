import { sql } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import type { AppDatabase, AppTransaction } from '../db/index.js';

type Database = AppDatabase | AppTransaction;

export interface TeamContact {
  teamId: string;
  taskId: string;
  replyTo?: string;
}

function denied(): never {
  throw new AppError(
    'TEAM_CONTACT_INVALID',
    'Check the active assignment, membership and linked question.',
    409,
  );
}

// Use operation results, never IDs an agent included in the message body. A
// queued question can already have a reply while its history is catching up.
export function conversation(db: Database, source: string, scope: TeamContact, question: string) {
  const row = db.get<{ peer: string; answered: number }>(sql`
    SELECT q.target_thread_id peer, EXISTS(
      SELECT 1 FROM session_messages r JOIN operations a ON a.client_operation_id=r.operation_id
      WHERE r.source_thread_id=q.target_thread_id AND r.target_thread_id=q.source_thread_id
        AND a.state='acknowledged' AND json_extract(a.result,'$.contact.replyTo')=q.operation_id
        AND json_extract(a.result,'$.contact.teamId')=${scope.teamId}
        AND json_extract(a.result,'$.contact.taskId')=${scope.taskId}
    ) answered
    FROM session_messages q JOIN operations o ON o.client_operation_id=q.operation_id
    WHERE q.operation_id=${question} AND q.source_thread_id=${source}
      AND o.state='acknowledged' AND json_extract(o.result,'$.contact.replyTo') IS NULL
      AND json_extract(o.result,'$.contact.teamId')=${scope.teamId}
      AND json_extract(o.result,'$.contact.taskId')=${scope.taskId}`);
  return row && { peer: row.peer, answered: !!row.answered };
}

export function assertContact(db: Database, source: string, target: string, contact: TeamContact) {
  const { teamId, taskId, replyTo } = contact;
  const assigned = replyTo ? target : source;
  const peer = replyTo ? source : target;
  if (
    source === target ||
    !db.get(sql`
    SELECT 1 FROM team_tasks t JOIN teams_state s ON s.enabled=1
    JOIN team_members a ON a.team_id=t.team_id AND a.thread_id=t.assignee_thread_id
    JOIN team_members b ON b.team_id=t.team_id AND b.thread_id=${peer}
    JOIN thread_links x ON x.thread_id=a.thread_id AND x.project_id IS a.project_id
    JOIN thread_links y ON y.thread_id=b.thread_id AND y.project_id IS b.project_id
    WHERE t.team_id=${teamId} AND t.id=${taskId} AND t.assignee_thread_id=${assigned}
    AND t.status NOT IN ('done','cancelled')`)
  )
    denied();
  if (replyTo && conversation(db, target, contact, replyTo)?.peer !== source) denied();
}

export function requireConversation(
  db: Database,
  source: string,
  scope: TeamContact,
  question: string,
) {
  const linked = conversation(db, source, scope, question);
  if (!linked) denied();
  return linked;
}
