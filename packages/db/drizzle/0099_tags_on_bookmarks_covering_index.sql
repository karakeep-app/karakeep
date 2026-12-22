DROP INDEX `tagsOnBookmarks_tagId_bookmarkId_idx`;--> statement-breakpoint
CREATE INDEX `tagsOnBookmarks_tagId_bookmarkId_idx` ON `tagsOnBookmarks` (`tagId`,`bookmarkId`,`attachedBy`);