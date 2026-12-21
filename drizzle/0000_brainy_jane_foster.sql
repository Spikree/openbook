CREATE TABLE `agent_sessions` (
	`openbook_id` text NOT NULL,
	`provider` text NOT NULL,
	`session_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`openbook_id`, `provider`),
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`openbook_id` text NOT NULL,
	`page_number` integer NOT NULL,
	`content` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chunks_document_idx` ON `chunks` (`document_id`);--> statement-breakpoint
CREATE INDEX `chunks_openbook_idx` ON `chunks` (`openbook_id`);--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`root_id` text NOT NULL,
	`name` text NOT NULL,
	`rel_path` text NOT NULL,
	`abs_path` text NOT NULL,
	`kind` text NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`modified_at` integer NOT NULL,
	`indexed_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`root_id`) REFERENCES `library_roots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `documents_openbook_idx` ON `documents` (`openbook_id`);--> statement-breakpoint
CREATE INDEX `documents_root_idx` ON `documents` (`root_id`);--> statement-breakpoint
CREATE TABLE `flashcards` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`front` text NOT NULL,
	`back` text NOT NULL,
	`interval` integer DEFAULT 1 NOT NULL,
	`ease_factor` real DEFAULT 2.5 NOT NULL,
	`due_date` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `flashcards_openbook_idx` ON `flashcards` (`openbook_id`);--> statement-breakpoint
CREATE TABLE `library_roots` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`added_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `library_roots_openbook_idx` ON `library_roots` (`openbook_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `library_roots_unique_path` ON `library_roots` (`openbook_id`,`path`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_openbook_idx` ON `messages` (`openbook_id`);--> statement-breakpoint
CREATE TABLE `notes` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`title` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notes_openbook_idx` ON `notes` (`openbook_id`);--> statement-breakpoint
CREATE TABLE `openbooks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `summaries` (
	`id` text PRIMARY KEY NOT NULL,
	`openbook_id` text NOT NULL,
	`document_id` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`openbook_id`) REFERENCES `openbooks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `summaries_openbook_idx` ON `summaries` (`openbook_id`);