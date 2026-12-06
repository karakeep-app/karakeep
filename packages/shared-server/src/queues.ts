import { z } from "zod";

import {
  EnqueueOptions,
  getQueueClient,
  Queue,
  QueueClient,
  QueueOptions,
} from "@karakeep/shared/queueing";
import { zRuleEngineEventSchema } from "@karakeep/shared/types/rules";

import { loadAllPlugins } from "./plugins";

export enum QueuePriority {
  Low = 50,
  Default = 0,
}

// Lazy client initialization - plugins are loaded on first access
// We cache the promise to ensure only one initialization happens even with concurrent calls
let clientPromise: Promise<QueueClient> | null = null;

function getClient(): Promise<QueueClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      await loadAllPlugins();
      return await getQueueClient();
    })();
  }
  return clientPromise;
}

/**
 * Creates a deferred queue that initializes lazily on first use.
 * This allows the module to be imported without requiring plugins to be loaded.
 */
function createDeferredQueue<T>(name: string, options: QueueOptions): Queue<T> {
  // Cache the promise to ensure only one queue is created even with concurrent calls
  let queuePromise: Promise<Queue<T>> | null = null;

  const ensureQueue = (): Promise<Queue<T>> => {
    if (!queuePromise) {
      queuePromise = (async () => {
        const client = await getClient();
        return client.createQueue<T>(name, options);
      })();
    }
    return queuePromise;
  };

  return {
    opts: options,
    name: () => name,
    ensureInit: async () => {
      await ensureQueue();
    },
    async enqueue(payload: T, opts?: EnqueueOptions) {
      return (await ensureQueue()).enqueue(payload, opts);
    },
    async stats() {
      return (await ensureQueue()).stats();
    },
    async cancelAllNonRunning() {
      const q = await ensureQueue();
      return q.cancelAllNonRunning?.() ?? 0;
    },
  };
}

export async function prepareQueue() {
  const client = await getClient();
  await client.prepare();
}

export async function startQueue() {
  const client = await getClient();
  await client.start();
}

// Link Crawler
export const zCrawlLinkRequestSchema = z.object({
  bookmarkId: z.string(),
  runInference: z.boolean().optional(),
  archiveFullPage: z.boolean().optional().default(false),
  storePdf: z.boolean().optional().default(false),
  // When set, only capture the requested offline copies (archiveFullPage /
  // storePdf) and leave the rest of the bookmark (crawl status, metadata,
  // content, screenshot, inference) untouched.
  offlineCopiesOnly: z.boolean().optional().default(false),
});
export type ZCrawlLinkRequest = z.input<typeof zCrawlLinkRequestSchema>;

export const LinkCrawlerQueue = createDeferredQueue<ZCrawlLinkRequest>(
  "link_crawler_queue",
  {
    defaultJobArgs: {
      numRetries: 5,
    },
    keepFailedJobs: false,
  },
);

// Separate queue for low priority link crawling (e.g. imports)
// This prevents low priority crawling from impacting the parallelism of the main queue
export const LowPriorityCrawlerQueue = createDeferredQueue<ZCrawlLinkRequest>(
  "low_priority_crawler_queue",
  {
    defaultJobArgs: {
      numRetries: 5,
    },
    keepFailedJobs: false,
  },
);

// Builds a stable, payload-derived idempotency key for crawler queue jobs.
// The payload is first filled in with the schema defaults, so leaving a flag
// out and passing its default produce the same key. Keys sort before
// serialization so `{a, b}` and `{b, a}` produce the same key, and differing
// flags (archiveFullPage, runInference, storePdf, offlineCopiesOnly) yield
// distinct keys so non-equivalent crawls are not deduped together.
export function buildCrawlIdempotencyKey(payload: ZCrawlLinkRequest): string {
  const canonical = zCrawlLinkRequestSchema.parse(payload);
  return `crawl:${JSON.stringify(canonical, Object.keys(canonical).sort())}`;
}

// Inference Worker
export const zOpenAIRequestSchema = z.object({
  bookmarkId: z.string(),
  type: z.enum(["summarize", "tag"]).default("tag"),
  // Precomputed embedding so tagging can find similar bookmarks via
  // search({vector}) without waiting for the vector to be indexed. Only set on
  // the embed -> tag path.
  embedding: z.array(z.number()).optional(),
});
export type ZOpenAIRequest = z.infer<typeof zOpenAIRequestSchema>;

export const OpenAIQueue = createDeferredQueue<ZOpenAIRequest>("openai_queue", {
  defaultJobArgs: {
    numRetries: 3,
  },
  keepFailedJobs: false,
});

// Embeddings Worker
//
// - "embed": entry point. Generates the bookmark embedding, then dispatches the
//   tagging job (carrying the vector) and an "index" job. Does NOT persist the
//   vector itself, so it never retries on indexing failures.
// - "index": persists a precomputed vector in the vector store. Its retries (the
//   slow Meilisearch index build) are isolated and never re-trigger tagging.
// - "delete": removes the vector from the store.
// - "delete_user": removes every vector of the user from the store (e.g. on
//   account deletion, where the bookmarks are cascade deleted from the DB).
export const zEmbeddingsRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("embed"),
    bookmarkId: z.string(),
    force: z.boolean().optional(),
    runTaggingOnComplete: z.boolean().optional().default(true),
    // Repairs are bounded: the job carries how many repair attempts led to it,
    // so a lasting store outage cannot keep re-embedding forever.
    repairAttempt: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("index"),
    bookmarkId: z.string(),
    userId: z.string(),
    embedding: z.array(z.number()),
    // Generation claimed by the embed run before it read the text. Used to
    // order writes so an older run cannot overwrite a newer vector. Optional
    // so jobs enqueued by an older version still validate and write as before.
    generation: z.number().int().optional(),
    // How many repairs led to this job. Optional for the same reason.
    repairAttempt: z.number().int().min(0).optional(),
    // sha256 of the text the embedding was generated from. Optional so jobs
    // enqueued by an older version still validate and write as before.
    textHash: z.string().optional(),
  }),
  z.object({
    type: z.literal("delete"),
    bookmarkId: z.string(),
    // The bookmark's owner, used to route the delete in per-user vector
    // stores. Optional, since older jobs don't carry it.
    userId: z.string().optional(),
  }),
  z.object({
    type: z.literal("delete_user"),
    userId: z.string(),
  }),
]);
export type ZEmbeddingsRequest = z.infer<typeof zEmbeddingsRequestSchema>;

export const EmbeddingsQueue = createDeferredQueue<ZEmbeddingsRequest>(
  "embeddings_queue",
  {
    defaultJobArgs: {
      numRetries: 3,
    },
    keepFailedJobs: false,
  },
);

// Search Indexing Worker
export const zSearchIndexingRequestSchema = z.union([
  z.object({
    bookmarkId: z.string(),
    type: z.enum(["index", "delete"]),
    // The bookmark's owner. Set on deletes so that per-user indexes can route
    // them (the bookmark row is already gone by then). Optional, since older
    // jobs don't carry it.
    userId: z.string().optional(),
  }),
  z.object({
    // Removes every document of the user from the index (e.g. on account
    // deletion, where the bookmarks are cascade deleted from the DB).
    userId: z.string(),
    type: z.literal("delete_user"),
  }),
]);
export type ZSearchIndexingRequest = z.infer<
  typeof zSearchIndexingRequestSchema
>;
export const SearchIndexingQueue = createDeferredQueue<ZSearchIndexingRequest>(
  "searching_indexing",
  {
    defaultJobArgs: {
      numRetries: 5,
    },
    keepFailedJobs: false,
  },
);

// Admin maintenance worker
export const zTidyAssetsRequestSchema = z.object({
  cleanDanglingAssets: z.boolean().optional().default(false),
  syncAssetMetadata: z.boolean().optional().default(false),
});
export type ZTidyAssetsRequest = z.infer<typeof zTidyAssetsRequestSchema>;

const zTidyAssetsTaskSchema = z.object({
  type: z.literal("tidy_assets"),
  args: zTidyAssetsRequestSchema,
});

const zMigrateLargeLinkHtmlTaskSchema = z.object({
  type: z.literal("migrate_large_link_html"),
});

const zPurgeBookmarksOverQuotaTaskSchema = z.object({
  type: z.literal("purge_bookmarks_over_quota"),
  args: z.object({
    userId: z.string(),
  }),
});

// System-wide tasks that can be triggered through the generic
// `runAdminMaintenanceTask` endpoint. User-scoped (and destructive) tasks
// have their own dedicated endpoints.
export const zSystemAdminMaintenanceTaskSchema = z.discriminatedUnion("type", [
  zTidyAssetsTaskSchema,
  zMigrateLargeLinkHtmlTaskSchema,
]);

export const zAdminMaintenanceTaskSchema = z.discriminatedUnion("type", [
  zTidyAssetsTaskSchema,
  zMigrateLargeLinkHtmlTaskSchema,
  zPurgeBookmarksOverQuotaTaskSchema,
]);

export type ZAdminMaintenanceTask = z.infer<typeof zAdminMaintenanceTaskSchema>;
export type ZAdminMaintenanceTaskType = ZAdminMaintenanceTask["type"];
export type ZAdminMaintenanceTidyAssetsTask = Extract<
  ZAdminMaintenanceTask,
  { type: "tidy_assets" }
>;
export type ZAdminMaintenanceMigrateLargeLinkHtmlTask = Extract<
  ZAdminMaintenanceTask,
  { type: "migrate_large_link_html" }
>;
export type ZAdminMaintenancePurgeBookmarksOverQuotaTask = Extract<
  ZAdminMaintenanceTask,
  { type: "purge_bookmarks_over_quota" }
>;

export const AdminMaintenanceQueue = createDeferredQueue<ZAdminMaintenanceTask>(
  "admin_maintenance_queue",
  {
    defaultJobArgs: {
      numRetries: 1,
    },
    keepFailedJobs: false,
  },
);

export async function triggerSearchReindex(
  bookmarkId: string,
  opts?: Omit<EnqueueOptions, "idempotencyKey">,
) {
  await SearchIndexingQueue.enqueue(
    {
      bookmarkId,
      type: "index",
    },
    {
      ...opts,
      idempotencyKey: `index:${bookmarkId}`,
    },
  );
}

export interface BookmarkEmbeddingChangeSet {
  title?: boolean;
  summary?: boolean;
  /** The bookmark's text or asset content. */
  content?: boolean;
  note?: boolean;
  tags?: boolean;
  linkMetadata?: boolean;
}

/**
 * Whether an edit changed any of the bookmark fields that feed its embedding.
 * Kept next to `triggerEmbeddingRefresh` so callers don't each have to know
 * which fields are part of the text.
 */
export function embeddingInputsChanged(
  changes: BookmarkEmbeddingChangeSet,
): boolean {
  return Boolean(
    changes.title ||
    changes.summary ||
    changes.content ||
    changes.note ||
    changes.tags ||
    changes.linkMetadata,
  );
}

/**
 * Re-enqueues embedding generation for a bookmark whose text changed. The
 * idempotency key coalesces bursts of edits into one pending job.
 */
export async function triggerEmbeddingRefresh(
  bookmarkId: string,
  opts?: Omit<EnqueueOptions, "idempotencyKey"> & { force?: boolean },
) {
  const { force, ...enqueueOptions } = opts ?? {};
  await EmbeddingsQueue.enqueue(
    {
      bookmarkId,
      type: "embed",
      runTaggingOnComplete: false,
      ...(force ? { force } : {}),
    },
    {
      ...enqueueOptions,
      idempotencyKey: `embed-refresh:${bookmarkId}`,
    },
  );
}

export const zvideoRequestSchema = z.object({
  bookmarkId: z.string(),
  url: z.string(),
  // Explicitly requested by the user (e.g. "Preserve Video"), as opposed to
  // the automatic download after a crawl.
  onDemand: z.boolean().optional(),
});
export type ZVideoRequest = z.infer<typeof zvideoRequestSchema>;

export const VideoWorkerQueue = createDeferredQueue<ZVideoRequest>(
  "video_queue",
  {
    defaultJobArgs: {
      numRetries: 5,
    },
    keepFailedJobs: false,
  },
);

// Feed Worker
export const zFeedRequestSchema = z.object({
  feedId: z.string(),
});
export type ZFeedRequestSchema = z.infer<typeof zFeedRequestSchema>;

export const FeedQueue = createDeferredQueue<ZFeedRequestSchema>("feed_queue", {
  defaultJobArgs: {
    // One retry is enough for the feed queue given that it's periodic
    numRetries: 1,
  },
  keepFailedJobs: false,
});

// Preprocess Assets
export const zAssetPreprocessingRequestSchema = z.object({
  bookmarkId: z.string(),
  fixMode: z.boolean().optional().default(false),
});
export type AssetPreprocessingRequest = z.infer<
  typeof zAssetPreprocessingRequestSchema
>;
export const AssetPreprocessingQueue =
  createDeferredQueue<AssetPreprocessingRequest>("asset_preprocessing_queue", {
    defaultJobArgs: {
      numRetries: 2,
    },
    keepFailedJobs: false,
  });

// Webhook worker
export const zWebhookRequestSchema = z.object({
  bookmarkId: z.string(),
  operation: z.enum(["crawled", "created", "edited", "ai tagged", "deleted"]),
  userId: z.string().optional(),
});
export type ZWebhookRequest = z.infer<typeof zWebhookRequestSchema>;
export const WebhookQueue = createDeferredQueue<ZWebhookRequest>(
  "webhook_queue",
  {
    defaultJobArgs: {
      numRetries: 3,
    },
    keepFailedJobs: false,
  },
);

// RuleEngine worker
export const zRuleEngineRequestSchema = z.object({
  bookmarkId: z.string(),
  events: z.array(zRuleEngineEventSchema),
});
export type ZRuleEngineRequest = z.infer<typeof zRuleEngineRequestSchema>;
export const RuleEngineQueue = createDeferredQueue<ZRuleEngineRequest>(
  "rule_engine_queue",
  {
    defaultJobArgs: {
      numRetries: 1,
    },
    keepFailedJobs: false,
  },
);

// Backup worker
export const zBackupRequestSchema = z.object({
  userId: z.string(),
  backupId: z.string().optional(),
});
export type ZBackupRequest = z.infer<typeof zBackupRequestSchema>;
export const BackupQueue = createDeferredQueue<ZBackupRequest>("backup_queue", {
  defaultJobArgs: {
    numRetries: 2,
  },
  keepFailedJobs: false,
});
