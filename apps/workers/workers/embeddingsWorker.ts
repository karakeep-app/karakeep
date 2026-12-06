import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { ZEmbeddingsRequest } from "@karakeep/shared-server";
import { db } from "@karakeep/db";
import { bookmarks } from "@karakeep/db/schema";
import {
  addLogFields,
  EmbeddingsQueue,
  OpenAIQueue,
  triggerEmbeddingRefresh,
  zEmbeddingsRequestSchema,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { EmbeddingClientFactory } from "@karakeep/shared/inference";
import logger from "@karakeep/shared/logger";
import {
  DequeuedJob,
  DequeuedJobError,
  getQueueClient,
} from "@karakeep/shared/queueing";
import {
  BookmarkVectorDocument,
  getVectorStoreClient,
  VectorStoreClient,
} from "@karakeep/shared/vectorStore";
import { Bookmark } from "@karakeep/trpc/models/bookmarks";

import { workerStatsCounter } from "../metrics";
import { withWorkerEventLog, withWorkerTracing } from "../workerTracing";
import {
  claimEmbeddingGeneration,
  claimVectorWrite,
} from "./utils/embeddingGeneration";
import { clearPendingEmbeddingStatus } from "./utils/embeddingStatus";

const MAX_EMBEDDING_CONTENT_EXCERPT_LENGTH = 3000;
const MAX_EMBEDDING_METADATA_LENGTH = 800;

export class EmbeddingsWorker {
  static async build() {
    logger.info("Starting embeddings worker ...");
    const worker = (await getQueueClient()).createRunner<ZEmbeddingsRequest>(
      EmbeddingsQueue,
      {
        run: withWorkerTracing(
          "embeddingsWorker.run",
          withWorkerEventLog("embeddingsWorker.run", runEmbeddings),
        ),
        onComplete: async (job) => {
          workerStatsCounter.labels("embeddings", "completed").inc();
          const jobId = job.id;
          logger.info(`[embeddings][${jobId}] Completed successfully`);
          // `success` is never written here: only the index run that actually
          // persisted a vector writes it, so a skipped index (superseded
          // generation, stale text, deleted bookmark) cannot claim the
          // bookmark is indexed.
        },
        onError: async (job) => {
          workerStatsCounter.labels("embeddings", "failed").inc();
          const jobId = job.id;
          logger.error(
            `[embeddings][${jobId}] embeddings job failed: ${job.error}\n${job.error.stack}`,
          );
          if (job.numRetriesLeft == 0) {
            workerStatsCounter.labels("embeddings", "failed_permanent").inc();
            await attemptMarkEmbeddingStatus(job.data, "failure");
            // If embedding generation permanently failed, still tag the bookmark
            // (without similarity context) so it isn't left untagged.
            if (
              job.data?.type === "embed" &&
              job.data.runTaggingOnComplete !== false
            ) {
              await enqueueTaggingFallback(job);
            }
          }
        },
      },
      {
        concurrency: serverConfig.embedding.numWorkers,
        pollIntervalMs: 1000,
        timeoutSecs: serverConfig.embedding.jobTimeoutSec,
        validator: zEmbeddingsRequestSchema,
      },
    );

    return worker;
  }
}

/**
 * Decides the `embeddingStatus` change a job is allowed to make on completion
 * or failure.
 *
 * `success` is never written here: only the `index` run that actually persisted
 * a vector writes it, so a skipped index (stale text, deleted bookmark) cannot
 * claim the bookmark is indexed. A failure is only written where the status is
 * still `pending`, so a failed refresh cannot downgrade a bookmark that already
 * has a usable vector.
 */
export function embeddingStatusUpdate(
  request: ZEmbeddingsRequest,
  status: "success" | "failure",
): { value: "success" | "failure"; onlyWhenPending: boolean } | null {
  if (request.type === "delete" || request.type === "delete_user") {
    return null;
  }
  if (status === "success") {
    return null;
  }
  return { value: status, onlyWhenPending: true };
}

async function attemptMarkEmbeddingStatus(
  jobData: object | undefined,
  status: "success" | "failure",
) {
  if (!jobData) {
    return;
  }
  try {
    const request = zEmbeddingsRequestSchema.parse(jobData);
    if (request.type === "delete" || request.type === "delete_user") {
      return;
    }
    const update = embeddingStatusUpdate(request, status);
    if (!update) {
      return;
    }
    await db
      .update(bookmarks)
      .set({ embeddingStatus: update.value })
      .where(
        and(
          eq(bookmarks.id, request.bookmarkId),
          update.onlyWhenPending
            ? eq(bookmarks.embeddingStatus, "pending")
            : undefined,
        ),
      );
  } catch (e) {
    logger.error(
      `Something went wrong when marking the embedding status: ${e}`,
    );
  }
}

/**
 * Confirms a bookmark's embedding once its vector was persisted. Called by the
 * `index` run only, right after `addVectors` succeeds.
 */
async function markEmbeddingSuccess(bookmarkId: string) {
  try {
    await db
      .update(bookmarks)
      .set({ embeddingStatus: "success" })
      .where(eq(bookmarks.id, bookmarkId));
  } catch (e) {
    logger.error(
      `Something went wrong when marking the embedding as successful: ${e}`,
    );
  }
}

async function enqueueTagging(
  bookmarkId: string,
  userId: string,
  priority: number | undefined,
  embedding?: number[],
) {
  await OpenAIQueue.enqueue(
    {
      bookmarkId,
      type: "tag",
      ...(embedding ? { embedding } : {}),
    },
    {
      priority,
      groupId: userId,
    },
  );
}

// Enqueue a vector-less tag job when the embed run produced no embedding (early
// returns / permanent generation failure). Looks up the user since the embed
// payload only carries the bookmark id.
async function enqueueTaggingFallback(
  job: DequeuedJob<ZEmbeddingsRequest> | DequeuedJobError<ZEmbeddingsRequest>,
) {
  if (job.data?.type !== "embed") {
    return;
  }
  const bookmarkId = job.data.bookmarkId;
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: {
      userId: true,
    },
  });
  if (!bookmark) {
    logger.warn(
      `[embeddings][${job.id}] Bookmark ${bookmarkId} not found, skipping tag enqueue`,
    );
    return;
  }
  await enqueueTagging(bookmarkId, bookmark.userId, job.priority);
}

async function fetchBookmark(bookmarkId: string) {
  return await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: true,
      text: true,
      asset: true,
      tagsOnBookmarks: {
        with: {
          tag: true,
        },
      },
    },
  });
}

function normalizeEmbeddingText(text: string | null | undefined) {
  const normalized = text?.replace(/\s+/g, " ").trim();
  return normalized && normalized.length > 0 ? normalized : null;
}

function truncateText(text: string, maxLength: number) {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function hostnameFromUrl(url: string | null | undefined) {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function urlForEmbedding(url: string | null | undefined) {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return normalizeEmbeddingText(url);
  }
}

function metadataForEmbedding(metadata: string | null | undefined) {
  const normalized = normalizeEmbeddingText(metadata);
  if (!normalized) {
    return null;
  }

  try {
    const parsed = JSON.parse(normalized) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const fields: string[] = [];
      for (const [key, value] of Object.entries(parsed)) {
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          fields.push(`${key}: ${value}`);
        }
      }
      if (fields.length > 0) {
        return truncateText(fields.join("; "), MAX_EMBEDDING_METADATA_LENGTH);
      }
    }
  } catch {
    // Fall back to the raw metadata string.
  }

  return truncateText(normalized, MAX_EMBEDDING_METADATA_LENGTH);
}

function appendProfileField(parts: string[], label: string, value: unknown) {
  if (value instanceof Date) {
    parts.push(`${label}: ${value.toISOString().slice(0, 10)}`);
    return;
  }
  if (typeof value !== "string") {
    return;
  }
  const normalized = normalizeEmbeddingText(value);
  if (normalized) {
    parts.push(`${label}: ${normalized}`);
  }
}

function contentBudget(maxTextLength: number) {
  return Math.max(
    500,
    Math.min(
      MAX_EMBEDDING_CONTENT_EXCERPT_LENGTH,
      Math.floor(maxTextLength * 0.4),
    ),
  );
}

async function buildEmbeddingText(
  bookmark: NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>,
): Promise<string | null> {
  const parts: string[] = [];

  appendProfileField(parts, "Title", bookmark.title);
  parts.push(`Type: ${bookmark.type}`);

  const tags = bookmark.tagsOnBookmarks.map((t) => t.tag.name).sort();
  if (tags.length > 0) {
    parts.push(`Tags: ${tags.join(", ")}`);
  }

  appendProfileField(parts, "Summary", bookmark.summary);
  appendProfileField(parts, "Note", bookmark.note);

  let rawContent: string | null = null;

  if (bookmark.link) {
    appendProfileField(parts, "Domain", hostnameFromUrl(bookmark.link.url));
    appendProfileField(parts, "URL", urlForEmbedding(bookmark.link.url));
    if (
      bookmark.link.title &&
      normalizeEmbeddingText(bookmark.link.title) !==
        normalizeEmbeddingText(bookmark.title)
    ) {
      appendProfileField(parts, "Page title", bookmark.link.title);
    }
    appendProfileField(parts, "Description", bookmark.link.description);
    appendProfileField(parts, "Author", bookmark.link.author);
    appendProfileField(parts, "Publisher", bookmark.link.publisher);
    appendProfileField(parts, "Published", bookmark.link.datePublished);
    rawContent = await Bookmark.getBookmarkPlainTextContent(
      bookmark.link,
      bookmark.userId,
    );
  } else if (bookmark.text) {
    appendProfileField(
      parts,
      "Source URL",
      urlForEmbedding(bookmark.text.sourceUrl),
    );
    appendProfileField(
      parts,
      "Source domain",
      hostnameFromUrl(bookmark.text.sourceUrl),
    );
    rawContent = bookmark.text.text;
  } else if (bookmark.asset) {
    appendProfileField(
      parts,
      "Source URL",
      urlForEmbedding(bookmark.asset.sourceUrl),
    );
    appendProfileField(
      parts,
      "Source domain",
      hostnameFromUrl(bookmark.asset.sourceUrl),
    );
    appendProfileField(parts, "File name", bookmark.asset.fileName);
    appendProfileField(parts, "Asset type", bookmark.asset.assetType);
    appendProfileField(
      parts,
      "Metadata",
      metadataForEmbedding(bookmark.asset.metadata),
    );
    rawContent = bookmark.asset.content;
  }

  const normalizedContent = normalizeEmbeddingText(rawContent);
  if (normalizedContent) {
    parts.push(
      `Content excerpt: ${truncateText(
        normalizedContent,
        contentBudget(serverConfig.embedding.contextLength),
      )}`,
    );
  }

  if (parts.length === 0) {
    return null;
  }

  const fullText = parts.join("\n\n");
  const maxTextLength = serverConfig.embedding.contextLength;
  return fullText.length > maxTextLength
    ? fullText.substring(0, maxTextLength)
    : fullText;
}

function hashEmbeddingText(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Whether the bookmark's text no longer matches the one the embedding was
 * generated from. Jobs enqueued by an older version carry no hash and are
 * written as before.
 */
export function isStaleEmbeddingText(
  currentText: string | null,
  textHash: string | undefined,
) {
  return (
    !!textHash && (!currentText || hashEmbeddingText(currentText) !== textHash)
  );
}

type EmbedRequest = Extract<ZEmbeddingsRequest, { type: "embed" }>;

async function runEmbeddings(job: DequeuedJob<ZEmbeddingsRequest>) {
  const jobId = job.id;
  const data = job.data;
  addLogFields<"embeddingsWorker.run">({
    "embedding.mode": data.type,
    ...(data.type === "delete_user"
      ? { "user.id": data.userId }
      : { "bookmark.id": data.bookmarkId }),
  });

  const vectorStoreClient = await getVectorStoreClient();
  if (!vectorStoreClient) {
    logger.debug(
      `[embeddings][${jobId}] Vector store is not configured, skipping embedding ${data.type}`,
    );
    // No vector can be stored, so a pending status would never settle.
    if (data.type === "embed" || data.type === "index") {
      await clearPendingEmbeddingStatus(data.bookmarkId);
    }
    // The vector cannot be stored, but the bookmark should still be tagged.
    if (data.type === "embed" && data.runTaggingOnComplete !== false) {
      await enqueueTaggingFallback(job);
    }
    return;
  }

  switch (data.type) {
    case "delete_user": {
      await vectorStoreClient.deleteUserVectors(data.userId);
      logger.info(
        `[embeddings][${jobId}] Deleted all embeddings of user ${data.userId}`,
      );
      return;
    }
    case "delete": {
      const bookmarkId = data.bookmarkId;
      await vectorStoreClient.deleteVectors([bookmarkId], {
        userId: data.userId,
      });
      logger.info(`[embeddings][${jobId}] Deleted embedding for ${bookmarkId}`);
      return;
    }
    case "index": {
      await runIndex(vectorStoreClient, job, data);
      return;
    }
    case "embed": {
      await runEmbed(job, data);
      return;
    }
  }
}

type IndexRequest = Extract<ZEmbeddingsRequest, { type: "index" }>;

/**
 * Persists a precomputed vector, but only if no vector generated from newer
 * text is already in the store.
 *
 * Generation order is the order in which the runs read the text (each run
 * claims its generation before reading), so a lower generation never
 * legitimately wins. See `runEmbed` for the claim and
 * `utils/embeddingGeneration.ts` for the comparison itself.
 */
export async function runIndex(
  vectorStoreClient: VectorStoreClient,
  job: DequeuedJob<ZEmbeddingsRequest>,
  data: IndexRequest,
) {
  const jobId = job.id;
  const bookmarkId = data.bookmarkId;

  // The text can change between the "embed" run that generated the vector and
  // this run that persists it: edits are coalesced by an idempotency key that
  // does not order runs, and with several workers an older run can finish
  // last. Never write a vector for text that is no longer current; queue a
  // refresh and let that run persist the latest text. That enqueue coalesces
  // with any other refresh of the bookmark, which is safe: a queued run reads
  // the current text, and one that already read older text repeats this check
  // when it indexes.
  //
  // Ordering is handled separately by the generation below: this fingerprint
  // only covers runs that carry one (edit-driven refreshes and admin
  // rebuilds), because a crawl's own tagging and summarising may legitimately
  // change the text right after its embed run.
  const bookmark = await fetchBookmark(bookmarkId);
  if (!bookmark) {
    logger.info(
      `[embeddings][${jobId}] Bookmark ${bookmarkId} was deleted before indexing, skipping ...`,
    );
    return;
  }
  if (
    data.textHash &&
    isStaleEmbeddingText(await buildEmbeddingText(bookmark), data.textHash)
  ) {
    logger.info(
      `[embeddings][${jobId}] The text of bookmark ${bookmarkId} changed after its embedding was generated, refreshing instead of indexing ...`,
    );
    await triggerEmbeddingRefresh(bookmarkId, {
      groupId: data.userId,
      priority: job.priority,
      ...(data.force ? { force: true } : {}),
    });
    return;
  }

  // A run can hold an older text than one that already indexed. Skipping
  // leaves the vector and the status to that newer run.
  if (data.generation !== undefined) {
    const claimed = await claimVectorWrite(bookmarkId, data.generation);
    if (!claimed) {
      workerStatsCounter.labels("embeddings", "superseded").inc();
      logger.info(
        `[embeddings][${jobId}] A newer embedding run already indexed bookmark ${bookmarkId}, skipping ...`,
      );
      return;
    }
  }

  const document: BookmarkVectorDocument = {
    id: bookmarkId,
    userId: data.userId,
    vector: data.embedding,
  };
  await vectorStoreClient.addVectors([document]);

  // The bookmark (or its whole user) might have been deleted after the
  // "embed" job read it, and the delete could have reached the store
  // before this add. If it's gone now, remove the vector again.
  const afterWrite = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: { id: true, embeddingIndexedGeneration: true },
  });
  if (!afterWrite) {
    logger.info(
      `[embeddings][${jobId}] Bookmark ${bookmarkId} was deleted while indexing, removing its embedding ...`,
    );
    await vectorStoreClient.deleteVectors([bookmarkId], {
      userId: data.userId,
    });
    return;
  }

  // Two index jobs for the same bookmark can pass the claim at the same time
  // and write out of order. If a newer generation landed while this run was
  // writing, the store may hold this run's older vector: re-embed to repair.
  if (
    data.generation !== undefined &&
    afterWrite.embeddingIndexedGeneration !== null &&
    afterWrite.embeddingIndexedGeneration > data.generation
  ) {
    workerStatsCounter.labels("embeddings", "repaired").inc();
    logger.warn(
      `[embeddings][${jobId}] A newer embedding run indexed bookmark ${bookmarkId} while this run was writing, refreshing ...`,
    );
    await triggerEmbeddingRefresh(bookmarkId, {
      groupId: data.userId,
      priority: job.priority,
      ...(data.force ? { force: true } : {}),
    });
    return;
  }

  // Only a run that persisted the vector may confirm it.
  await markEmbeddingSuccess(bookmarkId);

  logger.info(
    `[embeddings][${jobId}] Indexed embedding for bookmark ${bookmarkId} with ${data.embedding.length} dimensions`,
  );
}

// Generates the bookmark embedding and dispatches both the tagging job (carrying
// the vector, so tagging need not wait for indexing) and a separate "index" job
// that persists the vector. This run never calls addVectors, so it does not
// retry on indexing failures and therefore never re-triggers tagging.
async function runEmbed(
  job: DequeuedJob<ZEmbeddingsRequest>,
  data: EmbedRequest,
) {
  const jobId = job.id;
  const { bookmarkId, force } = data;
  const shouldTag = data.runTaggingOnComplete !== false;

  if (!serverConfig.embedding.enableAutoIndexing && !force) {
    logger.debug(
      `[embeddings][${jobId}] Bookmark embedding indexing is disabled, skipping embedding generation`,
    );
    await clearPendingEmbeddingStatus(bookmarkId);
    if (shouldTag) {
      await enqueueTaggingFallback(job);
    }
    return;
  }

  // Claim the generation *before* reading the text: claiming later would let a
  // run that read older text win over one that read newer text. The "no
  // embedding client" / "no content" paths below burn a generation, which is
  // harmless.
  const generation = await claimEmbeddingGeneration(bookmarkId);
  if (generation === null) {
    logger.warn(
      `[embeddings][${jobId}] Bookmark ${bookmarkId} not found, it might have been deleted already. Skipping ...`,
    );
    return;
  }

  const bookmark = await fetchBookmark(bookmarkId);
  if (!bookmark) {
    logger.warn(
      `[embeddings][${jobId}] Bookmark ${bookmarkId} not found, it might have been deleted already. Skipping ...`,
    );
    return;
  }

  addLogFields<"embeddingsWorker.run">({
    "user.id": bookmark.userId,
  });

  const embeddingClient = EmbeddingClientFactory.build();
  if (!embeddingClient) {
    logger.debug(
      `[embeddings][${jobId}] No embedding client configured, skipping embedding generation`,
    );
    await clearPendingEmbeddingStatus(bookmarkId);
    if (shouldTag) {
      await enqueueTagging(bookmarkId, bookmark.userId, job.priority);
    }
    return;
  }

  const embeddingText = await buildEmbeddingText(bookmark);
  if (!embeddingText) {
    logger.info(
      `[embeddings][${jobId}] No content found for bookmark ${bookmarkId}, skipping embedding generation`,
    );
    await clearPendingEmbeddingStatus(bookmarkId);
    if (shouldTag) {
      await enqueueTagging(bookmarkId, bookmark.userId, job.priority);
    }
    return;
  }

  addLogFields<"embeddingsWorker.run">({
    "embedding.text_size": embeddingText.length,
  });
  logger.debug(
    `[embeddings][${jobId}] Embedding text length: ${embeddingText.length} characters`,
  );

  const embeddingResponse = await embeddingClient.generateEmbeddingFromText([
    embeddingText,
  ]);

  if (
    !embeddingResponse.embeddings ||
    embeddingResponse.embeddings.length === 0
  ) {
    throw new Error(
      `[embeddings][${jobId}] No embeddings returned from inference client`,
    );
  }

  const embedding = embeddingResponse.embeddings[0]!;
  addLogFields<"embeddingsWorker.run">({
    "embedding.prompt_tokens": embeddingResponse.promptTokens,
    "embedding.total_tokens": embeddingResponse.totalTokens,
  });

  // Hand off persistence to a separate "index" job whose retries are isolated
  // from tagging, then dispatch tagging last so nothing after it can throw and
  // cause this run to retry (and double-enqueue tagging).
  await EmbeddingsQueue.enqueue(
    {
      type: "index",
      bookmarkId,
      userId: bookmark.userId,
      embedding,
      generation,
      // Edit-driven refreshes and admin rebuilds verify at index time that the
      // text they embedded is still current. A crawl's own embed does not: its
      // tagging and summarising may legitimately change the text right after
      // this run, and re-embedding for that would double the inference work.
      // This fingerprint is about text currency only: write ordering is
      // covered for every run by `generation`.
      ...(shouldTag ? {} : { textHash: hashEmbeddingText(embeddingText) }),
      ...(force ? { force: true } : {}),
    },
    {
      priority: job.priority,
      groupId: bookmark.userId,
    },
  );
  if (shouldTag) {
    await enqueueTagging(bookmarkId, bookmark.userId, job.priority, embedding);
  }

  logger.info(
    `[embeddings][${jobId}] Generated embedding for bookmark ${bookmarkId} with ${embedding.length} dimensions using ${embeddingResponse.totalTokens ?? "unknown"} tokens; dispatched indexing${shouldTag ? " + tagging" : ""}`,
  );
}
