type EventLogInternal =
  // Worker Events
  | {
      ["event.name"]: "crawlerWorker.run";
      "crawler.url"?: string;
      "crawler.domain"?: string;
      "crawler.status_code"?: number | null;
      "crawler.proxy"?: string;
      // Outcome of the preflight probe's metadata extraction.
      "crawler.probe.metadata"?:
        | "extracted"
        | "blocked_status"
        | "challenge_page"
        | "reused_stored"
        | "failed";
      // Whether the rendered page was considered blocked (retryable status
      // code or a detected challenge page), flipping metadata precedence to
      // the preflight probe.
      "crawler.render_blocked"?: boolean;
    }
  | {
      ["event.name"]: "inferenceWorker.run";
      "bookmark.id": string;
      "inference.type": "tag" | "summarize";
      "inference.model"?: string;
      "inference.total_tokens"?: number;
      "bookmark.url"?: string;
      "bookmark.domain"?: string;
      "bookmark.content_type"?: string;
      "crawler.status_code"?: number | null;
      "inference.prompt.custom_count"?: number;
      "inference.prompt.size"?: number;
      "inference.summary.size"?: number;
      "inference.tagging.style"?: string;
      "inference.tagging.lang"?: string;
      "inference.tagging.num_generated_tags"?: number;
      "inference.tagging.num_potential_relevant_tags"?: number;
    }
  | {
      ["event.name"]: "bookmark.summarize";
      "bookmark.id"?: string;
      "inference.model"?: string;
      "inference.total_tokens"?: number;
      "inference.prompt.custom_count"?: number;
      "inference.prompt.size"?: number;
      "inference.summary.size"?: number;
    }
  | {
      ["event.name"]: "feedWorker.run";
      "feed.id"?: string;
      "feed.url"?: string;
      "feed.status_code"?: number;
      "feed.items_found"?: number;
      "feed.items_new"?: number;
      "feed.bookmarks_created"?: number;
      "feed.bookmarks_failed"?: number;
      "feed.skipped_quota"?: boolean;
    }
  | {
      ["event.name"]: "assetPreprocessingWorker.run";
      "bookmark.id"?: string;
      "asset.type"?: string;
      "asset.size"?: number;
      "asset.content_type"?: string;
      "preprocessing.fix_mode"?: boolean;
      "preprocessing.changed"?: boolean;
    }
  | {
      ["event.name"]: "videoWorker.run";
      "bookmark.id"?: string;
    }
  | {
      ["event.name"]: "ttsWorker.run";
      "bookmark.id"?: string;
      "tts.chunk_count"?: number;
      "tts.text_size"?: number;
    }
  | {
      ["event.name"]: "webhookWorker.run";
      "bookmark.id"?: string;
      "webhook.operation"?: string;
      "webhook.matching_count"?: number;
      "webhook.delivered_count"?: number;
      "webhook.failed_count"?: number;
    }
  | {
      ["event.name"]: "ruleEngineWorker.run";
      "bookmark.id"?: string;
      "rule_engine.events_count"?: number;
      "rule_engine.matched_count"?: number;
    }
  | {
      ["event.name"]: "searchWorker.run";
      "search.op"?: "index" | "delete" | "delete_user";
      "bookmark.id"?: string;
      "search.document_size"?: number;
    }
  | {
      ["event.name"]: "embeddingsWorker.run";
      "bookmark.id"?: string;
      "embedding.mode"?: "embed" | "index" | "delete" | "delete_user";
      "embedding.text_size"?: number;
      "embedding.prompt_tokens"?: number;
      "embedding.total_tokens"?: number;
    }
  | {
      ["event.name"]: "backupWorker.run";
      "backup.id"?: string;
      "backup.bookmark_count"?: number;
      "backup.uncompressed_size"?: number;
      "backup.compressed_size"?: number;
    }
  | {
      ["event.name"]: "referralWorker.run";
      "referral.applied_count"?: number;
      "referral.deferred_count"?: number;
      "referral.voided_count"?: number;
      "referral.failed_count"?: number;
      "referral.expired_count"?: number;
    }
  // Product Events
  | {
      ["event.name"]: "user.login";
      ["user.id"]: string;
      "auth.provider": "credentials" | "oauth";
    }
  | {
      ["event.name"]: "user.login_failed";
      "user.email"?: string;
      "auth.failure_reason": string;
    }
  | {
      ["event.name"]: "user.signup";
      ["user.id"]?: string;
      "auth.provider": "credentials" | "oauth";
      "auth.failure_reason"?: string;
    }
  | { ["event.name"]: "user.password_change" }
  | {
      ["event.name"]: "user.delete";
      "user.deleted_id": string;
      "user.deleted_by": "self" | "admin";
    }
  | { ["event.name"]: "apiKey.revoke"; "apiKey.id": string }
  | {
      ["event.name"]: "connectedApp.disconnect";
      "connectedApp.client_id": string;
    }
  | {
      ["event.name"]: "bookmark.create";
      ["user.id"]: string;
      "bookmark.type": string;
      "bookmark.id": string;
      "bookmark.source"?: string;
      "bookmark.url"?: string;
      "bookmark.domain"?: string;
      "bookmark.asset_type"?: string;
      "bookmark.has_precrawled"?: boolean;
      "bookmark.crawl_priority"?: string;
      "bookmark.already_existed"?: boolean;
    }
  | { ["event.name"]: "bookmark.delete"; "bookmark.id"?: string }
  | {
      ["event.name"]: "bookmark.archive";
      "bookmark.id"?: string;
      "bookmark.archived"?: boolean;
    }
  | {
      ["event.name"]: "bookmark.favorite";
      "bookmark.id"?: string;
      "bookmark.favorited"?: boolean;
    }
  | {
      ["event.name"]: "bookmark.import";
      "import.source"?: string;
      "import.count"?: number;
    }
  | { ["event.name"]: "list.create"; "list.id"?: string }
  | {
      ["event.name"]: "list.share";
      "list.id"?: string;
      "list.public"?: boolean;
    }
  | { ["event.name"]: "tag.create"; "tag.id"?: string }
  | {
      ["event.name"]: "apiKey.create";
      "apiKey.id"?: string;
      "apiKey.source"?: "session" | "exchange";
    }
  | {
      ["event.name"]: "search.query";
      "search.has_query"?: boolean;
      "search.mode"?: "fts" | "semantic" | "hybrid";
      "search.degraded"?: boolean;
      "search.results_count"?: number;
    }
  | { ["event.name"]: "bookmarks.queried" }
  | {
      ["event.name"]: "mcp.tool_call";
      ["user.id"]: string;
      "mcp.tool": string;
      "mcp.client_id": string;
    }
  | {
      ["event.name"]: "subscription.checkout_started";
      "subscription.billing_period": "monthly" | "yearly";
    }
  | { ["event.name"]: "subscription.portal_opened" }
  | {
      ["event.name"]: "subscription.synced";
      "stripe.customer_id"?: string;
      "subscription.tier"?: string;
      "subscription.status"?: string;
      "subscription.prev_tier"?: string;
      "subscription.prev_status"?: string;
      "subscription.sync_skipped_reason"?: "unknown_customer" | "manual_tier";
      "subscription.cancel_at_period_end"?: boolean;
      "subscription.transition"?:
        | "upgrade"
        | "downgrade"
        | "renewed"
        | "scheduled_cancellation"
        | "resubscribe"
        | "payment_failed"
        | "no_change";
    }
  | {
      ["event.name"]: "subscription.webhook_received";
      "stripe.event_type": string;
      "stripe.customer_id"?: string;
    }
  | {
      ["event.name"]: "subscription.in_app_synced";
      "revenuecat.store"?: string;
      "revenuecat.product_id"?: string;
      "subscription.status"?: string;
      "subscription.prev_status"?: string;
      "subscription.tier"?: "paid" | "free" | "manual";
      "subscription.cancel_at_period_end"?: boolean;
      "subscription.is_sandbox"?: boolean;
      "subscription.sync_skipped_reason"?: "no_entitlement";
    }
  | {
      ["event.name"]: "subscription.in_app_webhook_received";
      "revenuecat.event_type"?: string;
      "revenuecat.synced_users_count"?: number;
    }
  | {
      ["event.name"]: "referral.attributed";
      "referral.id": string;
      "referral.referrer_user_id": string;
    }
  | {
      ["event.name"]: "referral.qualified";
      "referral.id": string;
    }
  | {
      ["event.name"]: "referral.voided";
      "referral.id": string;
      "referral.void_reason": string;
    }
  | {
      ["event.name"]: "referral.reward_applied";
      "referral.id": string;
    }
  | {
      ["event.name"]: "referral.reward_failed";
      "referral.id": string;
      "referral.attempt_count": number;
      "referral.exhausted": boolean;
      "referral.error_code"?: string;
    };

interface CommonEventLogFields {
  ["job.id"]: string;
  ["job.priority"]: number;
  ["job.run_number"]: number;
  ["user.id"]: string;
  ["user.role"]: string;
  ["user.tier"]: string;
  "bookmark.id"?: string;
}

export type EventLog = Partial<CommonEventLogFields> & EventLogInternal;

export type EventLogType = EventLog["event.name"];
