import { sql, type SQL } from 'drizzle-orm';

// Rank visible heads by publication (a revision of an old card is a new
// publication). An explicitly selected, still-visible version takes precedence.
// Keep this projection scalar: polling must never deserialize result bodies.
export function resultHeads(scope: SQL = sql`1`) {
  return sql`SELECT r.id, t.id taskId, t.team_id teamId, v.audience,
    t.status NOT IN ('done','cancelled') active, f.version designated,
    v.rowid rank, r.version <= r.read_version seen,
    coalesce(f.version,r.version) > r.read_version unread,
    row_number() OVER (PARTITION BY t.id, v.audience
      ORDER BY (f.version IS NOT NULL) DESC, v.rowid DESC) position
    FROM team_tasks t JOIN team_results r ON r.task_id=t.id
    JOIN team_result_revisions v ON v.result_id=r.id AND v.version=r.version
    LEFT JOIN team_result_revisions f ON f.result_id=r.id AND f.audience='user'
      AND f.version=json_extract(t.final_result,'$.version') AND f.version<=r.version
      AND r.id=json_extract(t.final_result,'$.resultId')
    WHERE ${scope}`;
}

export function currentResults(scope?: SQL) {
  return sql`SELECT *, active AND unread fresh FROM (${resultHeads(scope)})
    WHERE audience='user' AND position=1`;
}

export function currentUnread(scope?: SQL) {
  return sql`SELECT count(*) n FROM (${currentResults(scope)}) WHERE fresh`;
}
