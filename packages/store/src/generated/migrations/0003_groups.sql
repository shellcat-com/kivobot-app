CREATE TABLE `groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`member_ids` text NOT NULL,
	`lead_id` text,
	`snoozed_until` integer,
	`paused` integer NOT NULL,
	`status_preview` text NOT NULL,
	`status_unread` integer NOT NULL,
	`known_members` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_activity_at` integer
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_items` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`run_id` text,
	`session_id` text,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`streaming` integer NOT NULL,
	`from_helper` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`group_id` text
);
--> statement-breakpoint
INSERT INTO `__new_items`("rowid", "id", "bot_id", "run_id", "session_id", "kind", "data", "streaming", "from_helper", "created_at", "updated_at", "group_id") SELECT "rowid", "id", "bot_id", "run_id", "session_id", "kind", "data", "streaming", "from_helper", "created_at", "updated_at", NULL FROM `items`;--> statement-breakpoint
DROP TABLE `items`;--> statement-breakpoint
ALTER TABLE `__new_items` RENAME TO `items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `items_bot_order` ON `items` (`bot_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `items_group_order` ON `items` (`group_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `items_run` ON `items` (`run_id`);--> statement-breakpoint
CREATE INDEX `items_streaming` ON `items` (`streaming`);--> statement-breakpoint
ALTER TABLE `approvals` ADD `group_id` text;--> statement-breakpoint
ALTER TABLE `questions` ADD `group_id` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `group_id` text;--> statement-breakpoint
CREATE INDEX `runs_group` ON `runs` (`group_id`);