CREATE TABLE `team_inbox` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`result_id` text,
	`version` integer NOT NULL,
	`body` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `team_tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`result_id`) REFERENCES `team_results`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_inbox_result_id_unique` ON `team_inbox` (`result_id`);--> statement-breakpoint
CREATE INDEX `team_inbox_task_idx` ON `team_inbox` (`task_id`);
--> statement-breakpoint
-- Restore discoverability without scheduling any automatic turns. Use only
-- the current head and never infer the audience of an unclassified result.
INSERT INTO team_inbox (id, task_id, version, body)
SELECT lower(hex(randomblob(16))), id, 1,
  json_object('kind','question','state','pending','current',json('true'),
    'text',json_extract(waiting,'$.reason'),'options',json_extract(waiting,'$.options'),
    'source',json(coalesce(json_extract(waiting,'$.source'),source)), 'history',json('[]'))
FROM team_tasks
WHERE json_extract(waiting,'$.kind') = 'user'
  AND coalesce(json_extract(waiting,'$.audience'),'leader') = 'leader';
--> statement-breakpoint
INSERT INTO team_inbox (id, task_id, result_id, version, body)
SELECT lower(hex(randomblob(16))), r.task_id, r.id, 1,
  json_object('kind','result','state','pending','resultVersion',r.version,
    'text',json_extract(v.body,'$.title'),'source',json_extract(v.body,'$.source'),
    'history',json('[]'))
FROM team_results r JOIN team_result_revisions v ON v.result_id = r.id AND v.version = r.version
WHERE v.audience = 'leader';
