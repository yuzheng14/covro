CREATE TABLE `instructions` (
	`scope` text NOT NULL,
	`target` text NOT NULL,
	`content` text NOT NULL,
	`enabled` integer NOT NULL,
	`version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`scope`, `target`),
	CONSTRAINT "instruction_scope" CHECK(("instructions"."scope" = 'instance' AND "instructions"."target" = '') OR ("instructions"."scope" IN ('team', 'session') AND length("instructions"."target") > 0)),
	CONSTRAINT "instruction_state" CHECK("instructions"."enabled" IN (0, 1) AND "instructions"."version" > 0)
);
