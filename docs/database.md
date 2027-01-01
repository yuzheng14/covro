# Database compatibility

Application SemVer, DB Schema and backup format are independent. `package.json.covroDatabase` is the release contract. The current release directly reads/writes **Schema 23**, can migrate known schemas **1–23** forward to 23, and defines backup format **1**. Schema 1 maps to migration 0000 and Schema 23 maps to 0022. The Drizzle journal's format version is unrelated.

Schema 23 stores resident status on each team membership. Existing members start with protection off. Marking a member as resident protects its original session from archiving until every team releases the protection. Backups preserve each team's selection.

Schema 22 adds versioned instance, team and session instructions in `app.sqlite`. Cleared entries retain their version to reject stale edits. The migration starts with an empty table, leaves global and project files untouched, and keeps each team’s existing assignments in `team_members`. Backups include instruction text, including disabled entries.

Schema 21 records new task progress notes by task and version. The log starts empty. Existing task summaries, result history and read positions are preserved. Older progress notes that were overwritten cannot be reconstructed.

Schema 20 adds an optional final result reference to each task. Existing tasks have no selection. The reference names a user-visible card and a specific revision. Returning that card to team review clears the selection. The migration leaves historical answers, task versions, read positions and dispatch receipts intact.

Schema 19 adds task inbox records and processing history. It indexes existing internal questions and the current leader-addressed result revisions without generating notifications, changing read positions or replaying deliveries. Backups include inbox items, claims and receipts in the same SQLite database. After restore, review outstanding work manually. Schema 18 added manual thread unread marks.

Schema 16 adds Teams records to `app.sqlite`. New and upgraded instances start with Teams disabled. Enabling or disabling Teams leaves existing conversations and approvals untouched. The switch, membership, tasks, result revisions, read positions and request receipts survive restarts and are restored together.

Schema 17 adds optional member roles, task requirements, parent and dependency links, milestone evidence, deferrals, decision history and dispatch records. Existing tasks have no inferred dependencies, decisions or deliveries. The migration preserves the Teams switch, task versions, result history and retry receipts. Automatic review defaults to off on each team. Legacy questions and new member questions remain internal until a leader or the user explicitly forwards them. Decisions retain the identity of the person or session that answered.

Result audiences are recorded per revision. Unclassified legacy revisions retain their original read positions and stay available from their tasks. Publishing a revision defaults to the team leader. Only the leader and the user can address a revision to the user. Only a current revision explicitly addressed to the user counts as unread. Changing the audience adds a revision and preserves the read position. Restore a pre-upgrade backup to return to a Schema 16 build.

The database stores its ordinal in SQLite `PRAGMA user_version`. Startup checks every applied migration's SHA-256 and timestamp against the packaged migration chain. Legacy databases with user_version 0 are identified only through that chain. SQL, migration history and the public version commit in one transaction. Failed migrations preserve the prior version and data. Unknown tables without a valid journal, contradictory versions and divergent histories are rejected.

A backup from the same schema can be restored when history matches. An older backup needs a complete supported forward migration path; validate this on a temporary copy before replacing live data. A newer schema cannot be opened by an older application. Equal ordinal alone does not prove compatibility. Configuration and backup format must also be valid for the target application.

Downgrading the program while keeping current data requires the target to accept the current schema. Restoring an older backup additionally discards application data written since that backup. There are no automatic reverse migrations. A structural or persisted-data change incompatible with older writers requires a new migration and ordinal, even if the table layout is unchanged.

Add new migrations; never rewrite old migrations. Increment covroDatabase.schemaVersion to the migration count, maintain the minimum restorable version according to tested upgrade paths, and run `node --import tsx scripts/verify-database-contract.ts`. Release notes and npm metadata must report the target tag's contract. Previously published releases without this declaration have no advertised compatibility range; inspect their exact migration chain before attempting a rollback.
