import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getVectorStoreClient } from "@karakeep/shared/vectorStore";

import type { ZOpenAIRequest } from "@karakeep/shared-server";
import type {
  InferenceClient,
  InferenceResponse,
} from "@karakeep/shared/inference";
import type { ZTagStyle } from "@karakeep/shared/types/users";
import { db } from "@karakeep/db";
import {
  bookmarkAssets,
  bookmarks,
  bookmarkTags,
  customPrompts,
  tagsOnBookmarks,
  users,
} from "@karakeep/db/schema";
import {
  addLogFields,
  ASSET_TYPES,
  EmbeddingsQueue,
  readAsset,
  setSpanAttributes,
  triggerSearchReindex,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { buildImagePrompt } from "@karakeep/shared/prompts";
import { buildTextPrompt } from "@karakeep/shared/prompts.server";
import { DequeuedJob, EnqueueOptions } from "@karakeep/shared/queueing";
import { MAX_BOOKMARK_TITLE_LENGTH } from "@karakeep/shared/types/bookmarks";
import { RuleEngine } from "@karakeep/trpc/lib/ruleEngine";
import { Bookmark } from "@karakeep/trpc/models/bookmarks";
import { WebhooksService } from "@karakeep/trpc/models/webhooks.service";

import { getBookmarkDomain } from "../../network";
import { buildImpersonatingTRPCClient } from "../../trpc";

/**
 * The maximum length of the relevant tag names to avoid bloating the inference context.
 */
const RELEVANT_TAG_TRUNCATE_LENGTH = 1000;

const openAIResponseSchema = z.object({
  tags: z.array(z.string()),
});

// Ask structured-output providers for all three fields in one vision call.
const imageResponseSchema = openAIResponseSchema.extend({
  title: z.string(),
  description: z.string(),
});

function parseJsonFromLLMResponse(response: string): unknown {
  const trimmedResponse = response.trim();

  // Try parsing the response as-is first
  try {
    return JSON.parse(trimmedResponse);
  } catch {
    // If that fails, try to extract JSON from markdown code blocks
    const jsonBlockRegex = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/i;
    const match = trimmedResponse.match(jsonBlockRegex);

    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // Fall through to other extraction methods
      }
    }

    // Try to find JSON object boundaries in the text
    const jsonObjectRegex = /\{[\s\S]*\}/;
    const objectMatch = trimmedResponse.match(jsonObjectRegex);

    if (objectMatch) {
      try {
        return JSON.parse(objectMatch[0]);
      } catch {
        // Fall through to final attempt
      }
    }

    // Last resort: try to parse the original response again to get the original error
    return JSON.parse(trimmedResponse);
  }
}

function tagNormalizer() {
  // This function needs to be in sync with the generated normalizedName column in bookmarkTags
  function normalizeTag(tag: string) {
    return tag.toLowerCase().replace(/[ \-_]/g, "");
  }

  return {
    normalizeTag,
  };
}
async function buildPrompt(
  bookmark: NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>,
  tagStyle: ZTagStyle,
  inferredTagLang: string,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): Promise<string | null> {
  const prompts = await fetchCustomPrompts(bookmark.userId, "text");
  if (bookmark.link) {
    let content =
      (await Bookmark.getBookmarkPlainTextContent(
        bookmark.link,
        bookmark.userId,
      )) ?? "";

    if (!bookmark.link.description && !content) {
      // No content to infer from; signal skip to avoid marking job as failed
      logger.info(
        `[inference] No content found for link "${bookmark.id}". Skipping tagging.`,
      );
      return null;
    }
    return await buildTextPrompt(
      inferredTagLang,
      prompts,
      `URL: ${bookmark.link.url}
Title: ${bookmark.link.title ?? ""}
Description: ${bookmark.link.description ?? ""}
Content: ${content ?? ""}`,
      serverConfig.inference.contextLength,
      tagStyle,
      curatedTags,
      potentialRelevantTags,
    );
  }

  if (bookmark.text) {
    return await buildTextPrompt(
      inferredTagLang,
      prompts,
      bookmark.text.text ?? "",
      serverConfig.inference.contextLength,
      tagStyle,
      curatedTags,
      potentialRelevantTags,
    );
  }

  throw new Error("Unknown bookmark type");
}

async function inferTagsFromImage(
  jobId: string,
  bookmark: NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  tagStyle: ZTagStyle,
  inferredTagLang: string,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): Promise<InferenceResponse | null> {
  const { asset, metadata } = await readAsset({
    userId: bookmark.userId,
    assetId: bookmark.asset.assetId,
  });

  if (!asset) {
    throw new Error(
      `[inference][${jobId}] AssetId ${bookmark.asset.assetId} for bookmark ${bookmark.id} not found`,
    );
  }
  if (metadata.contentType === ASSET_TYPES.IMAGE_GIF) {
    logger.info(
      `[inference][${jobId}] Skipping inference for bookmark with id "${bookmark.id}" because it's a GIF.`,
    );
    return null;
  }

  const base64 = asset.toString("base64");
  addLogFields<"inferenceWorker.run">({
    "inference.model": serverConfig.inference.imageModel,
  });
  return inferenceClient.inferFromImage(
    buildImagePrompt(
      inferredTagLang,
      await fetchCustomPrompts(bookmark.userId, "images"),
      tagStyle,
      curatedTags,
      potentialRelevantTags,
    ),
    metadata.contentType,
    base64,
    { schema: imageResponseSchema, abortSignal },
  );
}

async function fetchCustomPrompts(
  userId: string,
  appliesTo: "text" | "images",
) {
  const prompts = await db.query.customPrompts.findMany({
    where: and(
      eq(customPrompts.userId, userId),
      inArray(customPrompts.appliesTo, ["all_tagging", appliesTo]),
    ),
    columns: {
      text: true,
    },
  });

  addLogFields<"inferenceWorker.run">({
    "inference.prompt.custom_count": prompts.length,
  });

  let promptTexts = prompts.map((p) => p.text);
  if (containsTagsPlaceholder(prompts)) {
    promptTexts = await replaceTagsPlaceholders(promptTexts, userId);
  }

  return promptTexts;
}

async function replaceTagsPlaceholders(
  prompts: string[],
  userId: string,
): Promise<string[]> {
  const api = await buildImpersonatingTRPCClient(userId);
  const tags = (await api.tags.list({})).tags;
  const tagsString = `[${tags.map((tag) => tag.name).join(", ")}]`;
  const aiTagsString = `[${tags
    .filter((tag) => tag.numBookmarksByAttachedType.human ?? true)
    .map((tag) => tag.name)
    .join(", ")}]`;
  const userTagsString = `[${tags
    .filter((tag) => tag.numBookmarksByAttachedType.human ?? false)
    .map((tag) => tag.name)
    .join(", ")}]`;

  return prompts.map((p) =>
    p
      .replaceAll("$tags", tagsString)
      .replaceAll("$aiTags", aiTagsString)
      .replaceAll("$userTags", userTagsString),
  );
}

function containsTagsPlaceholder(prompts: { text: string }[]): boolean {
  return (
    prompts.filter(
      (p) =>
        p.text.includes("$tags") ||
        p.text.includes("$aiTags") ||
        p.text.includes("$userTags"),
    ).length > 0
  );
}

async function inferTagsFromPDF(
  _jobId: string,
  bookmark: NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  tagStyle: ZTagStyle,
  inferredTagLang: string,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
) {
  const prompt = await buildTextPrompt(
    inferredTagLang,
    await fetchCustomPrompts(bookmark.userId, "text"),
    `Content: ${bookmark.asset.content}`,
    serverConfig.inference.contextLength,
    tagStyle,
    curatedTags,
    potentialRelevantTags,
  );
  addLogFields<"inferenceWorker.run">({
    "inference.model": serverConfig.inference.textModel,
    "inference.prompt.size": Buffer.byteLength(prompt, "utf8"),
  });
  return inferenceClient.inferFromText(prompt, {
    schema: openAIResponseSchema,
    abortSignal,
  });
}

async function inferTagsFromText(
  bookmark: NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  tagStyle: ZTagStyle,
  inferredTagLang: string,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
) {
  const prompt = await buildPrompt(
    bookmark,
    tagStyle,
    inferredTagLang,
    curatedTags,
    potentialRelevantTags,
  );
  if (!prompt) {
    return null;
  }
  addLogFields<"inferenceWorker.run">({
    "inference.model": serverConfig.inference.textModel,
    "inference.prompt.size": Buffer.byteLength(prompt, "utf8"),
  });
  return await inferenceClient.inferFromText(prompt, {
    schema: openAIResponseSchema,
    abortSignal,
  });
}

async function inferTags(
  jobId: string,
  bookmark: NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  tagStyle: ZTagStyle,
  inferredTagLang: string,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
) {
  setSpanAttributes({
    "user.id": bookmark.userId,
    "bookmark.id": bookmark.id,
    "inference.type": "tagging",
  });
  addLogFields<"inferenceWorker.run">({
    "user.id": bookmark.userId,
    "bookmark.url": bookmark.link?.url,
    "bookmark.domain": getBookmarkDomain(bookmark.link?.url),
    "bookmark.content_type": bookmark.type,
    "crawler.status_code": bookmark.link?.crawlStatusCode ?? undefined,
    "inference.tagging.style": tagStyle,
    "inference.tagging.lang": inferredTagLang,
    "inference.tagging.num_potential_relevant_tags":
      potentialRelevantTags?.length ?? 0,
  });

  let response: InferenceResponse | null;
  if (bookmark.link || bookmark.text) {
    response = await inferTagsFromText(
      bookmark,
      inferenceClient,
      abortSignal,
      tagStyle,
      inferredTagLang,
      curatedTags,
      potentialRelevantTags,
    );
  } else if (bookmark.asset) {
    switch (bookmark.asset.assetType) {
      case "image":
        response = await inferTagsFromImage(
          jobId,
          bookmark,
          inferenceClient,
          abortSignal,
          tagStyle,
          inferredTagLang,
          curatedTags,
          potentialRelevantTags,
        );
        break;
      case "pdf":
        response = await inferTagsFromPDF(
          jobId,
          bookmark,
          inferenceClient,
          abortSignal,
          tagStyle,
          inferredTagLang,
          curatedTags,
          potentialRelevantTags,
        );
        break;
      default:
        throw new Error(`[inference][${jobId}] Unsupported bookmark type`);
    }
  } else {
    throw new Error(`[inference][${jobId}] Unsupported bookmark type`);
  }

  if (!response) {
    // Skipped due to missing content or prompt; propagate skip
    return null;
  }

  try {
    const json = parseJsonFromLLMResponse(response.response);
    // Plain-output models can still return just tags. Only an image response
    // may supply display text, so a text model cannot rename a bookmark.
    const result =
      bookmark.asset?.assetType === "image"
        ? imageResponseSchema
            .partial({ title: true, description: true })
            .parse(json)
        : openAIResponseSchema.parse(json);
    let tags = result.tags;
    logger.info(
      `[inference][${jobId}] Inferring tag for bookmark "${bookmark.id}" used ${response.totalTokens} tokens and inferred: ${tags}`,
    );

    // Sometimes the tags contain the hashtag symbol, let's strip them out if they do.
    // Additionally, trim the tags to prevent whitespaces at the beginning/the end of the tag.
    tags = tags.map((t) => {
      let tag = t;
      if (tag.startsWith("#")) {
        tag = t.slice(1);
      }
      return tag.trim();
    });
    addLogFields<"inferenceWorker.run">({
      "inference.tagging.num_generated_tags": tags.length,
      "inference.total_tokens": response.totalTokens,
    });

    return { ...result, tags };
  } catch (e) {
    const responseSneak = response.response.substring(0, 20);
    throw new Error(
      `[inference][${jobId}] The model ignored our prompt and didn't respond with the expected JSON: ${JSON.stringify(e)}. Here's a sneak peak from the response: ${responseSneak}`,
    );
  }
}

async function saveTaggingResult(
  bookmarkId: string,
  result: { tags: string[]; title?: string; description?: string },
  userId: string,
) {
  const { tags: inferredTags } = result;
  const title = result.title?.trim().slice(0, MAX_BOOKMARK_TITLE_LENGTH);
  const description = result.description?.trim();
  if (!inferredTags.length && !title && !description) {
    return false;
  }

  // This transaction reads before writing, so reserve the writer slot before
  // taking a WAL snapshot that another connection could invalidate.
  const res = await db.transaction(
    (tx) => {
      // Check each field at write time. Edits made while the model was
      // running and values saved by an earlier attempt both take precedence.
      let imageTextChanged = false;
      if (title) {
        const updated = tx
          .update(bookmarks)
          .set({ title })
          .where(
            and(
              eq(bookmarks.id, bookmarkId),
              sql`coalesce(trim(${bookmarks.title}), '') = ''`,
            ),
          )
          .run();
        imageTextChanged = updated.changes > 0;
      }
      if (description) {
        const updated = tx
          .update(bookmarkAssets)
          .set({ description })
          .where(
            and(
              eq(bookmarkAssets.id, bookmarkId),
              sql`coalesce(trim(${bookmarkAssets.description}), '') = ''`,
            ),
          )
          .run();
        imageTextChanged ||= updated.changes > 0;
      }
      // An image can have a useful caption even when no tags were suggested.
      if (!inferredTags.length) {
        return { detachedTags: [], attachedTags: [], imageTextChanged };
      }

      // Attempt to match exiting tags with the new ones
      const { matchedTagIds, notFoundTagNames } = (() => {
        const { normalizeTag } = tagNormalizer();
        const normalizedInferredTags = inferredTags.map((t) => ({
          originalTag: t,
          normalizedTag: normalizeTag(t),
        }));

        const matchedTags = tx.query.bookmarkTags
          .findMany({
            where: and(
              eq(bookmarkTags.userId, userId),
              inArray(
                bookmarkTags.normalizedName,
                normalizedInferredTags.map((t) => t.normalizedTag),
              ),
            ),
          })
          .sync();

        const matchedTagIds = matchedTags.map((r) => r.id);
        const notFoundTagNames = normalizedInferredTags
          .filter(
            (t) =>
              !matchedTags.some(
                (mt) => normalizeTag(mt.name) === t.normalizedTag,
              ),
          )
          .map((t) => t.originalTag);

        return { matchedTagIds, notFoundTagNames };
      })();

      // Create tags that didn't exist previously
      let newTagIds: string[] = [];
      if (notFoundTagNames.length > 0) {
        newTagIds = tx
          .insert(bookmarkTags)
          .values(
            notFoundTagNames.map((t) => ({
              name: t,
              userId,
            })),
          )
          .onConflictDoNothing()
          .returning()
          .all()
          .map((t) => t.id);
      }

      // Delete old AI tags
      const detachedTags = tx
        .delete(tagsOnBookmarks)
        .where(
          and(
            eq(tagsOnBookmarks.attachedBy, "ai"),
            eq(tagsOnBookmarks.bookmarkId, bookmarkId),
          ),
        )
        .returning()
        .all();

      const allTagIds = new Set([...matchedTagIds, ...newTagIds]);

      // Attach new ones
      let attachedTags: { tagId: string; bookmarkId: string }[] = [];
      if (allTagIds.size > 0) {
        attachedTags = tx
          .insert(tagsOnBookmarks)
          .values(
            [...allTagIds].map((tagId) => ({
              tagId,
              bookmarkId,
              attachedBy: "ai" as const,
            })),
          )
          .onConflictDoNothing()
          .returning()
          .all();
      }

      return { detachedTags, attachedTags, imageTextChanged };
    },
    { behavior: "immediate" },
  );

  await RuleEngine.triggerOnEvent(userId, bookmarkId, [
    ...res.detachedTags.map((t) => ({
      type: "tagRemoved" as const,
      tagId: t.tagId,
    })),
    ...res.attachedTags.map((t) => ({
      type: "tagAdded" as const,
      tagId: t.tagId,
    })),
  ]);
  return res.imageTextChanged;
}

async function fetchBookmark(linkId: string) {
  return await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, linkId),
    with: {
      link: true,
      text: true,
      asset: true,
    },
  });
}

// Matches the rankingScoreThreshold the vector store applies in findSimilar, so
// the search({vector}) path returns comparably relevant neighbors.
const RELEVANT_TAG_SCORE_THRESHOLD = 0.75;

/**
 * Finds potentially relevant tags for the passed bookmarkId by finding similar
 * bookmarks and fetching their tags.
 *
 * When a freshly generated `embedding` is supplied, similarity is resolved via
 * search({vector}) — which does not require the bookmark to be indexed yet — so
 * tagging does not have to wait for the (slow) vector index build. Otherwise it
 * falls back to findSimilar({id}), which requires the bookmark to already be
 * indexed (e.g. a manual re-tag).
 */
async function getPotentiallyRelevantTags(
  jobId: string,
  bookmarkId: string,
  userId: string,
  embedding?: number[],
): Promise<string[] | null> {
  const client = await getVectorStoreClient();
  if (!client) {
    return null;
  }
  const userFilter = [
    {
      type: "eq" as const,
      field: "userId" as const,
      value: userId,
    },
  ];
  const similarBookmarkIds =
    embedding && embedding.length > 0
      ? await client
          .search({
            vector: embedding,
            // Fetch one extra so we can drop the bookmark itself if it happens
            // to already be indexed, and still keep up to 10 neighbors.
            limit: 11,
            filter: userFilter,
            rankingScoreThreshold: RELEVANT_TAG_SCORE_THRESHOLD,
          })
          .then((r) =>
            r.hits
              .filter((h) => h.id !== bookmarkId)
              .map((h) => h.id)
              .slice(0, 10),
          )
      : await client
          .findSimilar({
            id: bookmarkId,
            limit: 10,
            filter: userFilter,
          })
          .then((r) => r.hits.map((r) => r.id));

  if (similarBookmarkIds.length === 0) {
    return null;
  }

  const tags = await db
    .selectDistinct({ name: bookmarkTags.name })
    .from(bookmarkTags)
    .leftJoin(tagsOnBookmarks, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
    .where(inArray(tagsOnBookmarks.bookmarkId, similarBookmarkIds))
    .limit(100);

  // Let's try to use shorter tags first
  tags.sort((a, b) => a.name.length - b.name.length);

  const toKeep = [];
  let lengthSoFar = 0;
  for (const tag of tags) {
    // Account for the ", " separator between tags in the joined prompt output
    const separatorLen = toKeep.length > 0 ? 2 : 0;

    if (
      lengthSoFar + separatorLen + tag.name.length >
      RELEVANT_TAG_TRUNCATE_LENGTH
    ) {
      break;
    }
    toKeep.push(tag.name);
    lengthSoFar += tag.name.length;
  }

  logger.debug(
    `[inference][${jobId}] Will use ${toKeep.length} potential tags (out of ${tags.length}, across ${similarBookmarkIds.length} bookmarks) for the bookmark with id ${bookmarkId}: ${toKeep.join(", ")}`,
  );

  return [...toKeep];
}

export async function runTagging(
  bookmarkId: string,
  job: DequeuedJob<ZOpenAIRequest>,
  inferenceClient: InferenceClient,
) {
  if (!serverConfig.inference.enableAutoTagging) {
    logger.debug(
      `[inference][${job.id}] Skipping tagging job for bookmark with id "${bookmarkId}" because it's disabled in the config.`,
    );
    return;
  }
  const jobId = job.id;
  const bookmark = await fetchBookmark(bookmarkId);
  if (!bookmark) {
    throw new Error(
      `[inference][${jobId}] bookmark with id ${bookmarkId} was not found`,
    );
  }

  // Check user-level preference
  const userSettings = await db.query.users.findFirst({
    where: eq(users.id, bookmark.userId),
    columns: {
      autoTaggingEnabled: true,
      tagStyle: true,
      curatedTagIds: true,
      inferredTagLang: true,
    },
  });

  if (userSettings?.autoTaggingEnabled === false) {
    logger.debug(
      `[inference][${jobId}] Skipping tagging job for bookmark with id "${bookmarkId}" because user has disabled auto-tagging.`,
    );
    return;
  }

  // Resolve curated tag names if configured
  let curatedTagNames: string[] | undefined;
  let potentialRelevantTags: string[] | undefined = undefined;
  if (userSettings?.curatedTagIds && userSettings.curatedTagIds.length > 0) {
    const tags = await db.query.bookmarkTags.findMany({
      where: and(
        eq(bookmarkTags.userId, bookmark.userId),
        inArray(bookmarkTags.id, userSettings.curatedTagIds),
      ),
      columns: { name: true },
    });
    curatedTagNames = tags.map((t) => t.name);
  } else {
    // If no curated tags are configured, try to find some potentially relevant tags
    try {
      potentialRelevantTags =
        (await getPotentiallyRelevantTags(
          jobId,
          bookmarkId,
          bookmark.userId,
          job.data.embedding,
        )) ?? undefined;
    } catch (e) {
      logger.error(
        `[inference][${jobId}] Failed to find potentially relevant tags: ${e}`,
      );
    }
  }

  logger.info(
    `[inference][${jobId}] Starting an inference job for bookmark with id "${bookmark.id}"`,
  );

  const result = await inferTags(
    jobId,
    bookmark,
    inferenceClient,
    job.abortSignal,
    userSettings?.tagStyle ?? "as-generated",
    userSettings?.inferredTagLang ?? serverConfig.inference.inferredTagLang,
    curatedTagNames,
    potentialRelevantTags,
  );

  if (result === null) {
    logger.info(
      `[inference][${jobId}] Skipping tagging for bookmark "${bookmark.id}" due to missing content.`,
    );
    return;
  }

  const imageTextChanged = await saveTaggingResult(
    bookmarkId,
    result,
    bookmark.userId,
  );

  // Propagate priority to child jobs
  const enqueueOpts: EnqueueOptions = {
    priority: job.priority,
    groupId: bookmark.userId,
  };

  // Trigger a webhook
  {
    const webhookService = new WebhooksService(db);
    await webhookService.triggerWebhook(
      bookmarkId,
      "ai tagged",
      bookmark.userId,
      enqueueOpts,
    );
  }

  // Update the search index
  await triggerSearchReindex(bookmarkId, enqueueOpts);

  // The first embedding precedes tagging. Index newly saved visual details
  // without sending the bookmark back through vision inference.
  // A previous attempt may have committed the text but failed to enqueue it.
  const retryImageIndex =
    job.runNumber > 0 && bookmark.asset?.assetType === "image";
  if (
    (imageTextChanged || retryImageIndex) &&
    serverConfig.embedding.enableAutoIndexing
  ) {
    await EmbeddingsQueue.enqueue(
      { type: "embed", bookmarkId, runTaggingOnComplete: false },
      enqueueOpts,
    );
  }
}
