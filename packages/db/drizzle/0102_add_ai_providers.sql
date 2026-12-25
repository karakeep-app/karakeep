CREATE TABLE `aiProviders` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`baseUrl` text,
	`apiKey` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `aiTaskAssignments` (
	`task` text PRIMARY KEY NOT NULL,
	`providerId` text NOT NULL,
	`model` text NOT NULL,
	FOREIGN KEY (`providerId`) REFERENCES `aiProviders`(`id`) ON UPDATE no action ON DELETE restrict
);
