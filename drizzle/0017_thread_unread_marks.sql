CREATE TABLE `thread_unread_marks` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`mark_id` text NOT NULL,
	`completed_turn_id` text
);
