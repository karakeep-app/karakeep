CREATE TABLE `referralCodes` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`code` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referralCodes_userId_unique` ON `referralCodes` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `referralCodes_code_unique` ON `referralCodes` (`code`);--> statement-breakpoint
CREATE TABLE `referrals` (
	`id` text PRIMARY KEY NOT NULL,
	`referrerUserId` text,
	`referredUserId` text,
	`referredEmailHmac` text NOT NULL,
	`status` text DEFAULT 'signed_up' NOT NULL,
	`voidReason` text,
	`qualifyingInvoiceId` text,
	`qualifiedAt` integer,
	`eligibleAt` integer,
	`targetSubscriptionId` text,
	`targetPeriodEnd` integer,
	`attemptCount` integer DEFAULT 0 NOT NULL,
	`nextRetryAt` integer,
	`rewardedAt` integer,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	FOREIGN KEY (`referrerUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`referredUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referrals_referredUserId_unique` ON `referrals` (`referredUserId`);--> statement-breakpoint
CREATE INDEX `referrals_referrerUserId_status_idx` ON `referrals` (`referrerUserId`,`status`);--> statement-breakpoint
CREATE INDEX `referrals_status_eligibleAt_idx` ON `referrals` (`status`,`eligibleAt`);--> statement-breakpoint
CREATE INDEX `referrals_referredEmailHmac_idx` ON `referrals` (`referredEmailHmac`);