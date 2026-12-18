CREATE TABLE `team_members` (
	`team_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`project_id` text,
	PRIMARY KEY(`team_id`, `thread_id`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `team_members_thread_idx` ON `team_members` (`thread_id`);--> statement-breakpoint
CREATE TABLE `team_receipts` (
	`operation_id` text PRIMARY KEY NOT NULL,
	`digest` text NOT NULL,
	`receipt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `team_result_revisions` (
	`result_id` text NOT NULL,
	`version` integer NOT NULL,
	`body` text NOT NULL,
	PRIMARY KEY(`result_id`, `version`),
	FOREIGN KEY (`result_id`) REFERENCES `team_results`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `team_results` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`version` integer NOT NULL,
	`read_version` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `team_tasks`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "team_results_read" CHECK("team_results"."version" > 0 AND "team_results"."read_version" BETWEEN 0 AND "team_results"."version")
);
--> statement-breakpoint
CREATE INDEX `team_results_task_idx` ON `team_results` (`task_id`);--> statement-breakpoint
CREATE TABLE `team_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`version` integer NOT NULL,
	`title` text NOT NULL,
	`assignee_thread_id` text,
	`status` text NOT NULL,
	`next_step` text NOT NULL,
	`waiting` text,
	`source` text NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`assignee_thread_id`) REFERENCES `team_members`(`team_id`,`thread_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "team_tasks_status" CHECK("team_tasks"."status" IN ('unassigned', 'assigned', 'in_progress', 'blocked', 'done', 'cancelled') AND ("team_tasks"."status" = 'blocked') = ("team_tasks"."waiting" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `team_tasks_owner_idx` ON `team_tasks` (`team_id`,`assignee_thread_id`);--> statement-breakpoint
CREATE TABLE `teams` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`leader_thread_id` text NOT NULL,
	`version` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `teams_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`version` integer NOT NULL,
	CONSTRAINT "teams_singleton" CHECK("teams_state"."id" = 1 AND "teams_state"."enabled" IN (0, 1) AND "teams_state"."version" > 0)
);
