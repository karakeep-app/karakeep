DROP INDEX `importStaging_session_status_idx`;--> statement-breakpoint
CREATE INDEX `importStaging_session_status_createdAt_idx` ON `importStagingBookmarks` (`importSessionId`,`status`,`createdAt`);