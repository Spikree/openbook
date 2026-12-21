CREATE TABLE `exam_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`questions` text NOT NULL,
	`result` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `exam_sessions_openbook_idx` ON `exam_sessions` (`openbook_id`);--> statement-breakpoint
CREATE TABLE `mcq_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`questions` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mcq_sessions_openbook_idx` ON `mcq_sessions` (`openbook_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_summaries` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`document_id` text,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_summaries`("id", "openbook_id", "document_id", "content", "created_at") SELECT "id", "openbook_id", "document_id", "content", "created_at" FROM `summaries`;--> statement-breakpoint
DROP TABLE `summaries`;--> statement-breakpoint
ALTER TABLE `__new_summaries` RENAME TO `summaries`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `summaries_openbook_idx` ON `summaries` (`openbook_id`);--> statement-breakpoint
ALTER TABLE `messages` ADD `image` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `tools` text;