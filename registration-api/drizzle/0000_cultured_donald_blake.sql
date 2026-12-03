CREATE TABLE `registrations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`people` integer NOT NULL,
	`date` text DEFAULT '' NOT NULL,
	`memo` text DEFAULT '' NOT NULL,
	`participation` text DEFAULT 'joining' NOT NULL,
	`created_at` text NOT NULL
);
