CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`title` text NOT NULL,
	`scenes` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `videos_openbook_idx` ON `videos` (`openbook_id`);