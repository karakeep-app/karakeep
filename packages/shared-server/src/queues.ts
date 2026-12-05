import { z } from "zod";

import serverConfig from "@karakeep/shared/config";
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
// - "index": persists the precomputed vectors (the search profile and the
//   optional lean similar-articles vector) in the vector store. Its retries (the
//   slow Meilisearch index build) are isolated and never re-trigger tagging.
// - "delete": removes the vector from the store.
// - "delete_user": removes every vector of the user from the store (e.g. on
//   account deletion, where the bookmarks are cascade deleted from the DB).
//
// Both "embed" and "index" carry the vector slots they are concerned with, so a
// refresh that only affects one profile (e.g. the note, which is part of the
// search profile only) can leave the other vector alone.
const zEmbeddingSlotsSchema = z.array(z.enum(["search", "similar"])).min(1);
export type EmbeddingSlot = z.infer<typeof zEmbeddingSlotsSchema>[number];

/**
 * Which bookmark fields changed, grouped by the embedding inputs they feed.
 *
 * Keep this in sync with `buildSearchEmbeddingText` and
 * `buildSimilarEmbeddingText` in `apps/workers/workers/embeddingsWorker.ts`:
 * the lean similar-articles text embeds the title and the summary (or content
 * excerpt), while the rich search profile also embeds the note, the tags and
 * the link metadata.
 */
export interface BookmarkEmbeddingChangeSet {
  title?: boolean;
  summary?: boolean;
  /** The bookmark's text/asset content (used as the similar-text fallback). */
  content?: boolean;
  note?: boolean;
  tags?: boolean;
  /** URL, description, author, publisher, publication dates, ... */
  linkMetadata?: boolean;
}

/**
 * Returns the embedding slots that need to be regenerated after the passed
 * bookmark fields changed. Callers should not hand-roll this: forgetting a
 * field silently leaves a stale vector behind.
 */
export function getAffectedEmbeddingSlots(
  changes: BookmarkEmbeddingChangeSet,
): EmbeddingSlot[] {
  const affectsContent = Boolean(
    changes.title || changes.summary || changes.content,
  );
  // Without the related-articles feature there is no similar vector to keep
  // up to date.
  const affectsSimilar =
    serverConfig.embedding.enableSimilarArticles && affectsContent;
  const affectsSearch = Boolean(
    affectsContent || changes.note || changes.tags || changes.linkMetadata,
  );
  return [
    ...(affectsSearch ? (["search"] as const) : []),
    ...(affectsSimilar ? (["similar"] as const) : []),
  ];
}

export const zEmbeddingsRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("embed"),
    bookmarkId: z.string(),
    force: z.boolean().optional(),
    runTaggingOnComplete: z.boolean().optional().default(true),
    // Which vectors to (re)compute. Defaults to both. "search" can be
    // requested on its own because the search profile includes inputs (the
    // note, tags, link metadata, ...) that the lean similar-articles text does
    // not embed.
    slots: zEmbeddingSlotsSchema.optional(),
  }),
  z.object({
    type: z.literal("index"),
    bookmarkId: z.string(),
    userId: z.string(),
    // Whether the vectors come from a forced rebuild (admin regeneration).
    // Carried along so a stale run can re-enqueue another forced embed even
    // when automatic indexing is disabled.
    force: z.boolean().optional(),
    // Which vectors this job computed. Absent means both (jobs enqueued by
    // older versions only carried the search vector plus an optional similar
    // one).
    slots: zEmbeddingSlotsSchema.optional(),
    // Rich search-profile vector. Absent when the job only refreshes the
    // similar vector.
    embedding: z.array(z.number()).optional(),
    // Lean similar-articles vector. Absent when the job only refreshes the
    // search vector; `null` means the similar vector was recomputed from a
    // bookmark with no content to embed for it, so the stored one must be
    // cleared.
    similarEmbedding: z.array(z.number()).nullish(),
    // Fingerprints of the embedding texts the vectors were computed from.
    // The index job re-derives the texts and skips itself when they changed
    // in the meantime (a fresh embed job is enqueued instead), so a stale
    // generation can never overwrite a newer one. Optional for backward
    // compatibility with jobs enqueued by older versions.
    fingerprints: z
      .object({
        search: z.string().optional(),
        similar: z.string().optional(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal("delete"),
    bookmarkId: z.string(),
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

/**
 * Re-generates a bookmark's embedding after the text it's derived from changed
 * (e.g. a new or edited summary). Tagging is intentionally not re-run: the
 * embedding is only refreshed so similarity results stay up to date.
 *
 * `slots` narrows the refresh to the vectors whose inputs actually changed
 * (e.g. a note edit only needs the search profile). Omitting it refreshes both.
 *
 * The idempotency key is derived from the bookmark (and the refreshed slots),
 * so refreshes enqueued while an identical one is still pending coalesce
 * instead of piling up, without a narrow refresh swallowing a full one. The
 * pending job re-reads the bookmark state at run time, so the last enqueued
 * refresh always works on the newest text.
 */
export async function triggerEmbeddingRefresh(
  bookmarkId: string,
  opts?: Omit<EnqueueOptions, "idempotencyKey"> & {
    slots?: EmbeddingSlot[];
    force?: boolean;
  },
) {
  const { slots: requestedSlots, force, ...enqueueOptions } = opts ?? {};
  // When related articles are disabled there is no similar vector to generate,
  // so an unscoped refresh only needs the search profile. A similar-only
  // refresh has nothing left to do.
  const slots = (
    requestedSlots ??
    (serverConfig.embedding.enableSimilarArticles ? undefined : ["search"])
  )?.filter(
    (slot) =>
      slot !== "similar" || serverConfig.embedding.enableSimilarArticles,
  );
  if (slots?.length === 0) {
    return;
  }
  await EmbeddingsQueue.enqueue(
    {
      bookmarkId,
      type: "embed",
      runTaggingOnComplete: false,
      ...(slots ? { slots } : {}),
      ...(force ? { force } : {}),
    },
    {
      ...enqueueOptions,
      idempotencyKey: slots
        ? `embed-refresh:${bookmarkId}:${[...slots].sort().join("+")}`
        : `embed-refresh:${bookmarkId}`,
    },
  );
}

// Search Indexing Worker
export const zSearchIndexingRequestSchema = z.union([
  z.object({
    bookmarkId: z.string(),
    type: z.enum(["index", "delete"]),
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
