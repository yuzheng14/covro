CREATE TABLE `team_decisions` (
	`task_id` text NOT NULL,
	`version` integer NOT NULL,
	`body` text NOT NULL,
	PRIMARY KEY(`task_id`, `version`),
	FOREIGN KEY (`task_id`) REFERENCES `team_tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `team_members` ADD `role` text;--> statement-breakpoint
ALTER TABLE `team_members` ADD `responsibility` text;--> statement-breakpoint
ALTER TABLE `team_result_revisions` ADD `audience` text;--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `parent_task_id` text REFERENCES team_tasks(id);--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `deliverable` text;--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `deferred_until` text;--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `dependencies` text;--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `evidence` text;--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `decision_pending` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `team_tasks` ADD `dispatch` text;--> statement-breakpoint
ALTER TABLE `teams` ADD `auto_review` integer DEFAULT false NOT NULL;