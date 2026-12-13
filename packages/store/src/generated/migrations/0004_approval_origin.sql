ALTER TABLE `approvals` ADD `origin` text DEFAULT 'engine' NOT NULL;--> statement-breakpoint
UPDATE `approvals` SET `origin` = CASE
  WHEN `tool_kind` = 'other' AND `can_always_allow` = 0
    AND (`title` LIKE 'Create the routine %' OR `title` LIKE 'Create a new bot called %') THEN 'save'
  ELSE 'kivobot'
END WHERE `request_id` LIKE 'tool:%';
