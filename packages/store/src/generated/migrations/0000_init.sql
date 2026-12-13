CREATE TABLE `app_connections` (
	`app_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`url` text,
	`command` text,
	`state` text NOT NULL,
	`host` text,
	`error` text,
	`connected_at` integer,
	`meta` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `app_tool_levels` (
	`app_id` text NOT NULL,
	`tool` text NOT NULL,
	`level` text NOT NULL,
	`effect` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`app_id`, `tool`),
	FOREIGN KEY (`app_id`) REFERENCES `app_connections`(`app_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`run_id` text NOT NULL,
	`item_id` text NOT NULL,
	`tool_kind` text NOT NULL,
	`title` text NOT NULL,
	`detail` text NOT NULL,
	`warning` text,
	`status` text NOT NULL,
	`can_always_allow` integer NOT NULL,
	`expires_at` integer,
	`decided_at` integer,
	`helper_label` text,
	`request_id` text NOT NULL,
	`call_id` text,
	`decision` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `approvals_status` ON `approvals` (`status`);--> statement-breakpoint
CREATE INDEX `approvals_run` ON `approvals` (`run_id`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`action` text NOT NULL,
	`bot_id` text,
	`detail` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_log_at` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `bots` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`avatar_shape` text NOT NULL,
	`avatar_color` text NOT NULL,
	`job` text,
	`instructions` text,
	`is_primary` integer NOT NULL,
	`hidden` integer NOT NULL,
	`pinned` integer NOT NULL,
	`can_ask_team` integer NOT NULL,
	`template_id` text,
	`snoozed_until` integer,
	`paused` integer NOT NULL,
	`allowed_app_ids` text,
	`helpers_allowed` integer NOT NULL,
	`helper_connection_ids` text,
	`connection_id` text NOT NULL,
	`model` text,
	`effort` text,
	`permission_mode` text NOT NULL,
	`workspace_path` text NOT NULL,
	`load_project_instructions` integer NOT NULL,
	`status_state` text NOT NULL,
	`status_activity` text,
	`status_preview` text NOT NULL,
	`status_unread` integer NOT NULL,
	`status_needs_you` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_activity_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bots_slug_unique` ON `bots` (`slug`);--> statement-breakpoint
CREATE INDEX `bots_connection` ON `bots` (`connection_id`);--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`preset` text,
	`label` text NOT NULL,
	`enabled` integer NOT NULL,
	`display_name` text,
	`binary_path_override` text,
	`binary_path` text,
	`version` text,
	`state` text NOT NULL,
	`sign_in_method` text,
	`plan_label` text,
	`billing` text NOT NULL,
	`capabilities` text NOT NULL,
	`last_checked_at` integer,
	`error` text,
	`model_prefs` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `engine_processes` (
	`id` text PRIMARY KEY NOT NULL,
	`pid` integer NOT NULL,
	`start_key` text,
	`bot_id` text,
	`connection_id` text,
	`session_id` text,
	`started_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `items` (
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
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `items_bot_order` ON `items` (`bot_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `items_run` ON `items` (`run_id`);--> statement-breakpoint
CREATE INDEX `items_streaming` ON `items` (`streaming`);--> statement-breakpoint
CREATE TABLE `meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `permission_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`effect` text NOT NULL,
	`tool_kind` text NOT NULL,
	`prefix` text,
	`scope` text NOT NULL,
	`session_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `permission_rules_bot` ON `permission_rules` (`bot_id`);--> statement-breakpoint
CREATE TABLE `questions` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`run_id` text NOT NULL,
	`item_id` text NOT NULL,
	`questions` text NOT NULL,
	`status` text NOT NULL,
	`answers` text,
	`helper_label` text,
	`answered_by` text,
	`request_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`answered_at` integer,
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `questions_status` ON `questions` (`status`);--> statement-breakpoint
CREATE INDEX `questions_run` ON `questions` (`run_id`);--> statement-breakpoint
CREATE TABLE `routine_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`routine_id` text NOT NULL,
	`run_id` text,
	`status` text NOT NULL,
	`fired_at` integer NOT NULL,
	`ended_at` integer,
	`note` text,
	FOREIGN KEY (`routine_id`) REFERENCES `routines`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `routine_runs_routine` ON `routine_runs` (`routine_id`,`fired_at`);--> statement-breakpoint
CREATE TABLE `routines` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`name` text NOT NULL,
	`instruction` text NOT NULL,
	`schedule` text NOT NULL,
	`schedule_text` text NOT NULL,
	`enabled` integer NOT NULL,
	`missed_policy` text NOT NULL,
	`next_run_at` integer,
	`last_run_at` integer,
	`last_run_status` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `routines_bot` ON `routines` (`bot_id`);--> statement-breakpoint
CREATE INDEX `routines_next` ON `routines` (`next_run_at`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`session_id` text,
	`trigger` text NOT NULL,
	`trigger_ref` text,
	`status` text NOT NULL,
	`model` text,
	`effort` text,
	`permission_mode` text NOT NULL,
	`error` text,
	`usage` text,
	`queued_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer,
	`parent_run_id` text,
	`helper` text,
	`request` text NOT NULL,
	`connection_id` text,
	`priority` integer NOT NULL,
	`attempt` integer NOT NULL,
	`client_id` text,
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `runs_client` ON `runs` (`bot_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `runs_bot_status` ON `runs` (`bot_id`,`status`);--> statement-breakpoint
CREATE INDEX `runs_status` ON `runs` (`status`);--> statement-breakpoint
CREATE INDEX `runs_queued_at` ON `runs` (`queued_at`);--> statement-breakpoint
CREATE INDEX `runs_parent` ON `runs` (`parent_run_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`bot_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`workspace_path` text NOT NULL,
	`engine_session_id` text,
	`scope` text NOT NULL,
	`parent_run_id` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`end_reason` text,
	FOREIGN KEY (`bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_bot` ON `sessions` (`bot_id`,`scope`,`started_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `share_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`reader_bot_id` text NOT NULL,
	`source_bot_id` text NOT NULL,
	`reason` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`reader_bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_grants_reader` ON `share_grants` (`reader_bot_id`);--> statement-breakpoint
CREATE INDEX `share_grants_source` ON `share_grants` (`source_bot_id`);--> statement-breakpoint
CREATE TABLE `team_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`from_bot_id` text NOT NULL,
	`to_bot_id` text NOT NULL,
	`text` text NOT NULL,
	`reply` text,
	`status` text NOT NULL,
	`replied_late` integer NOT NULL,
	`asked_at` integer NOT NULL,
	`answered_at` integer,
	`from_run_id` text,
	`to_run_id` text,
	`depth` integer NOT NULL,
	FOREIGN KEY (`from_bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_bot_id`) REFERENCES `bots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `team_messages_from` ON `team_messages` (`from_bot_id`,`asked_at`);--> statement-breakpoint
CREATE INDEX `team_messages_to` ON `team_messages` (`to_bot_id`,`asked_at`);