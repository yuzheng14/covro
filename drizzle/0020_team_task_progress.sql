CREATE TABLE `team_task_progress` (
	`task_id` text NOT NULL,
	`version` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	`note` text NOT NULL,
	PRIMARY KEY(`task_id`, `version`),
	FOREIGN KEY (`task_id`) REFERENCES `team_tasks`(`id`) ON UPDATE no action ON DELETE no action
);
