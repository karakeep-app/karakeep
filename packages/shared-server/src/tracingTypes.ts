export type TracingAttributeKey =
  // User attributes
  | "user.id"
  | "user.role"
  | "user.tier"
  // RPC attributes
  | "rpc.system"
  | "rpc.method"
  | "rpc.type"
  // Job attributes
  | "job.id"
  | "job.priority"
  | "job.runNumber"
  | "job.groupId"
  // Bookmark attributes
  | "bookmark.id"
  | "bookmark.url"
  | "bookmark.domain"
  | "bookmark.content.size"
  | "bookmark.content.type"
  // Asset attributes
  | "asset.id"
  | "asset.type"
  | "asset.size"
  // Crawler-specific attributes
  | "crawler.forceStorePdf"
  | "crawler.archiveFullPage"
  | "crawler.offlineCopiesOnly"
  | "crawler.skipScreenshot"
  | "crawler.skipPdf"
  | "crawler.hasPrecrawledArchive"
  | "crawler.getContentType.statusCode"
  | "crawler.contentType"
  | "crawler.statusCode"
  | "crawler.proxy"
  | "crawler.cleanup.hasPage"
  | "crawler.cleanup.pageClosed"
  | "crawler.cleanup.contextClosed"
  | "crawler.challenge.cleared"
  | "crawler.challenge.waitMs"
  | "crawler.contentSettle.settled"
  | "crawler.contentSettle.waitMs"
  | "crawler.contentSettle.finalLength"
  // Database attributes
  | "db.system"
  | "db.statement"
  | "db.operation"
  // Inference-specific attributes
  | "inference.tagging.numGeneratedTags"
  | "inference.tagging.style"
  | "inference.summary.size"
  | "inference.lang"
  | "inference.prompt.size"
  | "inference.prompt.customCount"
  | "inference.totalTokens"
  | "inference.model"
  | "inference.type";

export type TracingAttributes = Partial<
  Record<TracingAttributeKey, string | number | boolean>
>;
