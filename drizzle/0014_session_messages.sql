CREATE TABLE `session_messages` (
	`operation_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`source_thread_id` text NOT NULL,
	`source_turn_id` text NOT NULL,
	`source_call_id` text NOT NULL,
	`target_thread_id` text NOT NULL,
	`body` text NOT NULL,
	`observed_turn_id` text,
	FOREIGN KEY (`operation_id`) REFERENCES `operations`(`client_operation_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "session_messages_kind_check" CHECK("session_messages"."kind" = 'agent')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_messages_source_call` ON `session_messages` (`source_thread_id`,`source_call_id`);