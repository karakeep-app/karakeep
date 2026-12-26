import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";

import {
  BookmarkTypes,
  DEFAULT_READABLE_CONTENT_MAX_CHARS,
  MAX_READABLE_CONTENT_MAX_CHARS,
  zAssetSchema,
  zBookmarkReadableContentFormatSchema,
  zManipulatedTagSchema,
  zNewBookmarkRequestSchema,
  zUpdateBookmarksRequestSchema,
} from "@karakeep/shared/types/bookmarks";
import { Asset } from "@karakeep/trpc/models/assets";

import { apiKeyScopeMiddleware } from "../middlewares/apiKeyScopes";
import { authMiddleware } from "../middlewares/auth";
import { createRateLimitMiddleware } from "../middlewares/rateLimit";
import { rejectMutationInReadOnlyMode } from "../middlewares/readOnlyMode";
import { adaptPagination, zPagination } from "../utils/pagination";
import {
  chunkReadableContent,
  decodeReadableContentCursor,
} from "../utils/readableContent";
import {
  zGetBookmarkQueryParamsSchema,
  zGetBookmarkSearchParamsSchema,
  zIncludeContentSearchParamsSchema,
  zStringBool,
} from "../utils/types";
import { uploadAsset, uploadBodyLimit } from "../utils/upload";

const app = new Hono()
  .use(authMiddleware)

  // GET /bookmarks
  .get(
    "/",
    zValidator(
      "query",
      z
        .object({
          favourited: zStringBool.optional(),
          archived: zStringBool.optional(),
        })
        .extend(zGetBookmarkQueryParamsSchema.shape)
        .extend(zPagination.shape),
    ),
    async (c) => {
      const searchParams = c.req.valid("query");
      const bookmarks = await c.var.api.bookmarks.getBookmarks(searchParams);
      return c.json(adaptPagination(bookmarks), 200);
    },
  )

  // POST /bookmarks
  .post("/", zValidator("json", zNewBookmarkRequestSchema), async (c) => {
    const body = c.req.valid("json");
    const bookmark = await c.var.api.bookmarks.createBookmark({
      ...body,
      source: body.source || "api",
    });
    return c.json(bookmark, bookmark.alreadyExists ? 200 : 201);
  })

  // GET /bookmarks/search
  .get(
    "/search",
    zValidator(
      "query",
      z
        .object({
          q: z.string(),
          limit: z.coerce.number().optional(),
          cursor: z
            .string()
            .optional()
            .transform((val) =>
              val ? { ver: 1 as const, offset: parseInt(val) } : undefined,
            ),
        })
        .extend(zGetBookmarkSearchParamsSchema.shape),
    ),
    async (c) => {
      const searchParams = c.req.valid("query");
      const bookmarks = await c.var.api.bookmarks.searchBookmarks({
        text: searchParams.q,
        cursor: searchParams.cursor,
        limit: searchParams.limit,
        sortOrder: searchParams.sortOrder,
        searchMode: searchParams.searchMode,
        includeContent: searchParams.includeContent,
      });
      return c.json(
        {
          bookmarks: bookmarks.bookmarks,
          nextCursor: bookmarks.nextCursor
            ? `${bookmarks.nextCursor.offset}`
            : null,
        },
        200,
      );
    },
  )

  // GET /bookmarks/check-url
  .get(
    "/check-url",
    zValidator(
      "query",
      z.object({
        url: z.string(),
      }),
    ),
    async (c) => {
      const { url } = c.req.valid("query");
      const result = await c.var.api.bookmarks.checkUrl({ url });
      return c.json(result, 200);
    },
  )

  .post(
    "/singlefile",
    rejectMutationInReadOnlyMode,
    apiKeyScopeMiddleware("assets", "readwrite"),
    apiKeyScopeMiddleware("bookmarks", "readwrite"),
    // createBookmark has its own limit, but it's only checked after the upload.
    createRateLimitMiddleware({
      name: "bookmarks.singlefile",
      windowMs: 60 * 1000,
      maxRequests: 30,
    }),
    zValidator(
      "query",
      z.object({
        ifexists: z
          .enum([
            "skip",
            "overwrite",
            "overwrite-recrawl",
            "append",
            "append-recrawl",
          ])
          .optional()
          .default("skip"),
      }),
    ),
    uploadBodyLimit,
    zValidator(
      "form",
      z.object({
        url: z.string(),
        file: z.instanceof(File),
      }),
    ),
    async (c) => {
      const form = c.req.valid("form");
      const up = await uploadAsset(c.var.ctx.user, c.var.ctx.db, form);
      if ("error" in up) {
        return c.json({ error: up.error }, up.status);
      }
      const bookmark = await c.var.api.bookmarks
        .createBookmark({
          type: BookmarkTypes.LINK,
          url: form.url,
          precrawledArchiveId: up.assetId,
          source: "singlefile",
        })
        .catch(async (e) => {
          await Asset.deleteUnusedUpload(c.var.ctx, up.assetId);
          throw e;
        });
      if (bookmark.alreadyExists) {
        const ifexists = c.req.valid("query").ifexists;
        switch (ifexists) {
          case "skip":
            await Asset.deleteUnusedUpload(c.var.ctx, up.assetId);
            break;
          case "overwrite-recrawl":
          case "overwrite": {
            const existingPrecrawledArchiveId = bookmark.assets
              .filter((a) => a.assetType == "precrawledArchive")
              .at(-1)?.id;
            if (existingPrecrawledArchiveId) {
              await c.var.api.assets.replaceAsset({
                bookmarkId: bookmark.id,
                oldAssetId: existingPrecrawledArchiveId,
                newAssetId: up.assetId,
              });
            } else {
              await c.var.api.assets.attachAsset({
                bookmarkId: bookmark.id,
                asset: {
                  id: up.assetId,
                  assetType: "precrawledArchive",
                },
              });
            }
            if (ifexists == "overwrite-recrawl") {
              await c.var.api.bookmarks.recrawlBookmark({
                bookmarkId: bookmark.id,
              });
            }
            break;
          }
          case "append-recrawl":
          case "append": {
            await c.var.api.assets.attachAsset({
              bookmarkId: bookmark.id,
              asset: {
                id: up.assetId,
                assetType: "precrawledArchive",
              },
            });
            if (ifexists == "append-recrawl") {
              await c.var.api.bookmarks.recrawlBookmark({
                bookmarkId: bookmark.id,
              });
            }
            break;
          }
        }
        return c.json(bookmark, 200);
      } else {
        return c.json(bookmark, 201);
      }
    },
  )

  // GET /bookmarks/[bookmarkId]/content
  .get(
    "/:bookmarkId/content",
    zValidator(
      "query",
      z.object({
        format: zBookmarkReadableContentFormatSchema.optional(),
        maxChars: z.coerce
          .number()
          .int()
          .min(1)
          .max(MAX_READABLE_CONTENT_MAX_CHARS)
          .optional()
          .default(DEFAULT_READABLE_CONTENT_MAX_CHARS),
        cursor: z.string().optional(),
      }),
    ),
    async (c) => {
      const bookmarkId = c.req.param("bookmarkId");
      const query = c.req.valid("query");
      const cursor = query.cursor
        ? decodeReadableContentCursor(query.cursor)
        : null;

      if (query.cursor && !cursor) {
        return c.json(
          { code: "INVALID_CURSOR", message: "The cursor is invalid." },
          400,
        );
      }

      const format = query.format ?? cursor?.format ?? "markdown";
      if (
        cursor &&
        (cursor.bookmarkId !== bookmarkId || cursor.format !== format)
      ) {
        return c.json(
          {
            code: "INVALID_CURSOR",
            message: "The cursor does not match this bookmark or format.",
          },
          400,
        );
      }

      const readableContent =
        await c.var.api.bookmarks.getBookmarkReadableContent({
          bookmarkId,
          format,
        });

      if (cursor && cursor.contentVersion !== readableContent.contentVersion) {
        return c.json(
          {
            code: "CONTENT_CHANGED",
            message:
              "The bookmark content changed after this cursor was issued. Restart from the first page.",
          },
          409,
        );
      }

      const chunk = chunkReadableContent({
        bookmarkId,
        content: readableContent.content,
        contentVersion: readableContent.contentVersion,
        format,
        maxChars: query.maxChars,
        start: cursor?.offset,
      });
      if (!chunk) {
        return c.json(
          {
            code: "INVALID_CURSOR",
            message: "The cursor points beyond the bookmark content.",
          },
          400,
        );
      }

      c.header("ETag", `"${readableContent.contentVersion}"`);
      return c.json({
        ...readableContent,
        ...chunk,
      });
    },
  )

  // GET /bookmarks/[bookmarkId]
  .get(
    "/:bookmarkId",
    zValidator("query", zIncludeContentSearchParamsSchema),
    async (c) => {
      const bookmarkId = c.req.param("bookmarkId");
      const searchParams = c.req.valid("query");
      const bookmark = await c.var.api.bookmarks.getBookmark({
        bookmarkId,
        includeContent: searchParams.includeContent,
      });
      return c.json(bookmark, 200);
    },
  )

  // PATCH /bookmarks/[bookmarkId]
  .patch(
    "/:bookmarkId",
    zValidator(
      "json",
      zUpdateBookmarksRequestSchema.omit({ bookmarkId: true }),
    ),
    async (c) => {
      const bookmarkId = c.req.param("bookmarkId");
      const body = c.req.valid("json");
      const bookmark = await c.var.api.bookmarks.updateBookmark({
        bookmarkId,
        ...body,
      });
      return c.json(bookmark, 200);
    },
  )

  // DELETE /bookmarks/[bookmarkId]
  .delete("/:bookmarkId", async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    await c.var.api.bookmarks.deleteBookmark({ bookmarkId });
    return c.body(null, 204);
  })

  // GET /bookmarks/[bookmarkId]/lists
  .get("/:bookmarkId/lists", async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    const resp = await c.var.api.lists.getListsOfBookmark({ bookmarkId });
    return c.json(resp, 200);
  })

  // GET /bookmarks/[bookmarkId]/assets
  .get("/:bookmarkId/assets", async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    const resp = await c.var.api.bookmarks.getBookmark({ bookmarkId });
    return c.json({ assets: resp.assets }, 200);
  })

  // POST /bookmarks/[bookmarkId]/assets
  .post("/:bookmarkId/assets", zValidator("json", zAssetSchema), async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    const body = c.req.valid("json");
    const asset = await c.var.api.assets.attachAsset({
      bookmarkId,
      asset: body,
    });
    return c.json(asset, 201);
  })

  // PUT /bookmarks/[bookmarkId]/assets/[assetId]
  .put(
    "/:bookmarkId/assets/:assetId",
    zValidator("json", z.object({ assetId: z.string() })),
    async (c) => {
      const bookmarkId = c.req.param("bookmarkId");
      const assetId = c.req.param("assetId");
      const body = c.req.valid("json");
      await c.var.api.assets.replaceAsset({
        bookmarkId,
        oldAssetId: assetId,
        newAssetId: body.assetId,
      });
      return c.body(null, 204);
    },
  )

  // DELETE /bookmarks/[bookmarkId]/assets/[assetId]
  .delete("/:bookmarkId/assets/:assetId", async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    const assetId = c.req.param("assetId");
    await c.var.api.assets.detachAsset({ bookmarkId, assetId });
    return c.body(null, 204);
  })

  // POST /bookmarks/[bookmarkId]/tags
  .post(
    "/:bookmarkId/tags",
    zValidator("json", z.object({ tags: z.array(zManipulatedTagSchema) })),
    async (c) => {
      const bookmarkId = c.req.param("bookmarkId");
      const body = c.req.valid("json");
      const resp = await c.var.api.bookmarks.updateTags({
        bookmarkId,
        attach: body.tags,
        detach: [],
      });
      return c.json({ attached: resp.attached }, 200);
    },
  )

  // DELETE /bookmarks/[bookmarkId]/tags
  .delete(
    "/:bookmarkId/tags",
    zValidator("json", z.object({ tags: z.array(zManipulatedTagSchema) })),
    async (c) => {
      const bookmarkId = c.req.param("bookmarkId");
      const body = c.req.valid("json");
      const resp = await c.var.api.bookmarks.updateTags({
        bookmarkId,
        detach: body.tags,
        attach: [],
      });
      return c.json({ detached: resp.detached }, 200);
    },
  )

  // POST /bookmarks/[bookmarkId]/summarize
  .post("/:bookmarkId/summarize", async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    const bookmark = await c.var.api.bookmarks.summarizeBookmark({
      bookmarkId,
    });
    return c.json(bookmark, 200);
  })

  // GET /bookmarks/[bookmarkId]/highlights
  .get("/:bookmarkId/highlights", async (c) => {
    const bookmarkId = c.req.param("bookmarkId");
    const resp = await c.var.api.highlights.getForBookmark({ bookmarkId });
    return c.json(resp, 200);
  });

export default app;
