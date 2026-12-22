import { createHash } from "node:crypto";

import { TRPCError } from "@trpc/server";
import {
  AnyColumn,
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  ne,
  or,
  SQL,
  sql,
} from "drizzle-orm";
import invariant from "tiny-invariant";
import TurndownService from "turndown";
import { z } from "zod";

import { db as DONT_USE_db } from "@karakeep/db";
import {
  assets,
  AssetTypes,
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarksInLists,
  bookmarkTags,
  bookmarkTexts,
  rssFeedImportsTable,
  tagsOnBookmarks,
} from "@karakeep/db/schema";
import {
  deleteAsset,
  EmbeddingsQueue,
  readAsset,
  SearchIndexingQueue,
} from "@karakeep/shared-server";

import { WebhooksService } from "./webhooks.service";
import { getAlignedExpiry } from "@karakeep/shared-server/signedTokens";
import {
  BookmarkTypes,
  DEFAULT_NUM_BOOKMARKS_PER_PAGE,
  zGetBookmarksRequestSchema,
} from "@karakeep/shared/types/bookmarks";
import type {
  ZBareBookmark,
  ZBookmark,
  ZBookmarkContent,
  ZBookmarkReadableContent,
  ZBookmarkReadableContentFormat,
  ZPublicBookmark,
} from "@karakeep/shared/types/bookmarks";
import type { ZCursor } from "@karakeep/shared/types/pagination";
import {
  getBookmarkLinkAssetIdOrUrl,
  getBookmarkTitle,
} from "@karakeep/shared/utils/bookmarkUtils";
import { htmlToPlainText } from "@karakeep/shared-server/htmlToPlainText";

import { AuthedContext } from "..";
import { mapDBAssetTypeToUserType } from "../lib/attachments";
import { getPreferredLinkPreview } from "../lib/linkPreview";
import { Asset } from "./assets";
import { List } from "./lists";

async function dummyDrizzleReturnType() {
  const x = await DONT_USE_db.query.bookmarks.findFirst({
    with: {
      tagsOnBookmarks: {
        with: {
          tag: true,
        },
      },
      link: true,
      text: true,
      asset: true,
      assets: true,
    },
  });
  if (!x) {
    throw new Error();
  }
  return x;
}

type FullBookmarkQueryReturnType = Awaited<
  ReturnType<typeof dummyDrizzleReturnType>
>;

type BookmarkQueryReturnType = Omit<
  FullBookmarkQueryReturnType,
  "link" | "asset"
> & {
  link:
    | (Omit<NonNullable<FullBookmarkQueryReturnType["link"]>, "htmlContent"> & {
        htmlContent?: string | null;
      })
    | null;
  asset:
    | (Omit<NonNullable<FullBookmarkQueryReturnType["asset"]>, "content"> & {
        content?: string | null;
      })
    | null;
};

const turndownService = new TurndownService({
  bulletListMarker: "-",
  headingStyle: "atx",
});

export class BareBookmark {
  protected constructor(
    protected ctx: AuthedContext,
    private bareBookmark: ZBareBookmark,
  ) {}

  get id() {
    return this.bareBookmark.id;
  }

  get createdAt() {
    return this.bareBookmark.createdAt;
  }

  get userId() {
    return this.bareBookmark.userId;
  }

  static async bareFromId(ctx: AuthedContext, bookmarkId: string) {
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
    });

    if (!bookmark) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Bookmark not found",
      });
    }

    if (!(await BareBookmark.isAllowedToAccessBookmark(ctx, bookmark))) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Bookmark not found",
      });
    }

    return new BareBookmark(ctx, bookmark);
  }

  protected static async isAllowedToAccessBookmark(
    ctx: AuthedContext,
    { id: bookmarkId, userId: bookmarkOwnerId }: { id: string; userId: string },
  ): Promise<boolean> {
    if (bookmarkOwnerId == ctx.user.id) {
      return true;
    }
    const bookmarkLists = await List.forBookmark(ctx, bookmarkId);
    return bookmarkLists.some((l) => l.canUserView());
  }

  ensureOwnership() {
    if (this.bareBookmark.userId != this.ctx.user.id) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "User is not allowed to access resource",
      });
    }
  }
}

export class Bookmark extends BareBookmark {
  protected constructor(
    ctx: AuthedContext,
    private bookmark: ZBookmark,
  ) {
    super(ctx, bookmark);
  }

  private static async toZodSchema(
    bookmark: BookmarkQueryReturnType,
    includeContent: boolean,
  ): Promise<ZBookmark> {
    const { tagsOnBookmarks, link, text, asset, assets, ...rest } = bookmark;

    let content: ZBookmarkContent = {
      type: BookmarkTypes.UNKNOWN,
    };
    if (link) {
      content = {
        type: BookmarkTypes.LINK,
        screenshotAssetId: assets.find(
          (a) => a.assetType == AssetTypes.LINK_SCREENSHOT,
        )?.id,
        pdfAssetId: assets.find((a) => a.assetType == AssetTypes.LINK_PDF)?.id,
        fullPageArchiveAssetId: assets.find(
          (a) => a.assetType == AssetTypes.LINK_FULL_PAGE_ARCHIVE,
        )?.id,
        precrawledArchiveAssetId: assets.find(
          (a) => a.assetType == AssetTypes.LINK_PRECRAWLED_ARCHIVE,
        )?.id,
        imageAssetId: assets.find(
          (a) => a.assetType == AssetTypes.LINK_BANNER_IMAGE,
        )?.id,
        videoAssetId: assets.find((a) => a.assetType == AssetTypes.LINK_VIDEO)
          ?.id,
        url: link.url,
        title: link.title,
        description: link.description,
        imageUrl: link.imageUrl,
        favicon: link.favicon,
        htmlContent: includeContent
          ? await Bookmark.getBookmarkHtmlContent(
              {
                contentAssetId: link.contentAssetId,
                htmlContent: link.htmlContent ?? null,
              },
              bookmark.userId,
            )
          : null,
        readerViewStatus: link.readerViewStatus,
        readerViewScore: link.readerViewScore,
        preferredPreview: getPreferredLinkPreview({
          readerViewStatus: link.readerViewStatus,
          readerViewReasons: link.readerViewReasons,
          crawlStatusCode: link.crawlStatusCode,
          hasScreenshot: assets.some(
            (asset) => asset.assetType === AssetTypes.LINK_SCREENSHOT,
          ),
        }),
        crawledAt: link.crawledAt,
        crawlStatus: link.crawlStatus,
        author: link.author,
        publisher: link.publisher,
        datePublished: link.datePublished,
        dateModified: link.dateModified,
      };
    }
    if (text) {
      content = {
        type: BookmarkTypes.TEXT,
        // It's ok to include the text content as it's usually not big and is used to render the text bookmark card.
        text: text.text ?? "",
        sourceUrl: text.sourceUrl,
      };
    }
    if (asset) {
      content = {
        type: BookmarkTypes.ASSET,
        assetType: asset.assetType,
        assetId: asset.assetId,
        fileName: asset.fileName,
        sourceUrl: asset.sourceUrl,
        size: assets.find((a) => a.id == asset.assetId)?.size,
        content: includeContent ? (asset.content ?? null) : null,
      };
    }

    return {
      tags: tagsOnBookmarks
        .map((t) => ({
          attachedBy: t.attachedBy,
          ...t.tag,
        }))
        .sort((a, b) =>
          a.attachedBy === "ai" ? 1 : b.attachedBy === "ai" ? -1 : 0,
        ),
      content,
      assets: assets.map((a) => ({
        id: a.id,
        assetType: mapDBAssetTypeToUserType(a.assetType),
        fileName: a.fileName,
        size: a.size,
      })),
      firstCreatedAt: bookmark.dbCreatedAt,
      ...rest,
    };
  }

  static async fromId(
    ctx: AuthedContext,
    bookmarkId: string,
    includeContent: boolean,
  ) {
    const bookmark = includeContent
      ? await ctx.db.query.bookmarks.findFirst({
          where: eq(bookmarks.id, bookmarkId),
          with: {
            tagsOnBookmarks: {
              with: {
                tag: true,
              },
            },
            link: true,
            text: true,
            asset: true,
            assets: true,
          },
        })
      : await ctx.db.query.bookmarks.findFirst({
          where: eq(bookmarks.id, bookmarkId),
          with: {
            tagsOnBookmarks: {
              with: {
                tag: true,
              },
            },
            link: {
              columns: {
                htmlContent: false,
              },
            },
            text: true,
            asset: {
              columns: {
                content: false,
              },
            },
            assets: true,
          },
        });

    if (!bookmark) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Bookmark not found",
      });
    }

    if (!(await BareBookmark.isAllowedToAccessBookmark(ctx, bookmark))) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Bookmark not found",
      });
    }
    return Bookmark.fromData(
      ctx,
      await Bookmark.toZodSchema(bookmark, includeContent),
    );
  }

  static fromData(ctx: AuthedContext, data: ZBookmark) {
    return new Bookmark(ctx, data);
  }

  static async buildDebugInfo(ctx: AuthedContext, bookmarkId: string) {
    // Verify the user is an admin
    if (ctx.user.role !== "admin") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Admin access required",
      });
    }

    const PRIVACY_REDACTED_ASSET_TYPES = new Set<AssetTypes>([
      AssetTypes.USER_UPLOADED,
      AssetTypes.BOOKMARK_ASSET,
    ]);

    const bookmark = await ctx.db.query.bookmarks.findFirst({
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
        assets: true,
      },
    });

    if (!bookmark) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Bookmark not found",
      });
    }

    // Build link info
    let linkInfo = null;
    if (bookmark.link) {
      const htmlContentPreview = await (async () => {
        try {
          const content = await Bookmark.getBookmarkHtmlContent(
            bookmark.link!,
            bookmark.userId,
          );
          return content ? content.substring(0, 1000) : null;
        } catch {
          return null;
        }
      })();

      linkInfo = {
        url: bookmark.link.url,
        crawlStatus: bookmark.link.crawlStatus ?? "pending",
        crawlStatusCode: bookmark.link.crawlStatusCode,
        crawledAt: bookmark.link.crawledAt,
        hasHtmlContent: !!bookmark.link.htmlContent,
        hasContentAsset: !!bookmark.link.contentAssetId,
        htmlContentPreview,
      };
    }

    // Build text info
    let textInfo = null;
    if (bookmark.text) {
      textInfo = {
        hasText: !!bookmark.text.text,
        sourceUrl: bookmark.text.sourceUrl,
      };
    }

    // Build asset info
    let assetInfo = null;
    if (bookmark.asset) {
      assetInfo = {
        assetType: bookmark.asset.assetType,
        hasContent: !!bookmark.asset.content,
        fileName: bookmark.asset.fileName,
      };
    }

    // Build tags
    const tags = bookmark.tagsOnBookmarks.map((t) => ({
      id: t.tag.id,
      name: t.tag.name,
      attachedBy: t.attachedBy,
    }));

    // Build assets list with signed URLs (exclude userUploaded)
    const assetsWithUrls = bookmark.assets.map((a) => {
      // Generate signed token with 10 mins expiry
      const expiresAt = Date.now() + 10 * 60 * 1000; // 10 mins
      // Exclude userUploaded assets for privacy reasons
      const url = !PRIVACY_REDACTED_ASSET_TYPES.has(a.assetType)
        ? Asset.getPublicSignedAssetUrl(a.id, bookmark.userId, expiresAt)
        : null;

      return {
        id: a.id,
        assetType: a.assetType,
        size: a.size,
        url,
      };
    });

    return {
      id: bookmark.id,
      type: bookmark.type,
      source: bookmark.source,
      firstCreatedAt: bookmark.dbCreatedAt,
      createdAt: bookmark.createdAt,
      modifiedAt: bookmark.modifiedAt,
      title: bookmark.title,
      summary: bookmark.summary,
      taggingStatus: bookmark.taggingStatus,
      summarizationStatus: bookmark.summarizationStatus,
      embeddingStatus: bookmark.embeddingStatus,
      userId: bookmark.userId,
      linkInfo,
      textInfo,
      assetInfo,
      tags,
      assets: assetsWithUrls,
    };
  }

  static async loadMulti(
    ctx: AuthedContext,
    // `ids` is intentionally not part of the public getBookmarks API; it's
    // only settable by server-side callers (search, public lists).
    input: z.infer<typeof zGetBookmarksRequestSchema> & { ids?: string[] },
  ): Promise<{
    bookmarks: Bookmark[];
    nextCursor: ZCursor | null;
  }> {
    if (input.ids && input.ids.length == 0) {
      return { bookmarks: [], nextCursor: null };
    }
    if (!input.limit) {
      // When loading by ids, callers expect all requested bookmarks back,
      // not a single default-sized page.
      input.limit = input.ids
        ? input.ids.length
        : DEFAULT_NUM_BOOKMARKS_PER_PAGE;
    }

    // Validate that only one of listId, tagId, or rssFeedId is specified
    // Combined filters are not supported as they would require different query strategies
    const filterCount = [input.listId, input.tagId, input.rssFeedId].filter(
      (f) => f !== undefined,
    ).length;
    if (filterCount > 1) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Cannot filter by multiple of listId, tagId, and rssFeedId simultaneously",
      });
    }

    // Smart lists are queried through their condition on the bookmarks table
    let smartListCondition: SQL | undefined;
    if (input.listId) {
      const list = await List.fromId(ctx, input.listId);
      if (list.type === "smart") {
        smartListCondition = await list.getBookmarksCondition(undefined, {
          preferOrderedScan: true,
        });
        delete input.listId;
      }
    }

    // Build cursor condition for pagination using row-value tuple comparisons
    // rather than `lastSavedAt < ? OR (lastSavedAt = ? AND id <= ?)`: with
    // ANALYZE stats, SQLite cannot seek on the OR expression (scanning from
    // page 1 for DESC, or using MULTI-INDEX OR + TEMP B-TREE for ASC).
    const buildCursorCondition = (
      createdAtCol: typeof bookmarks.createdAt,
      idCol: typeof bookmarks.id,
    ): SQL | undefined => {
      if (!input.cursor) return undefined;

      if (input.sortOrder === "asc") {
        return sql`(${createdAtCol}, ${idCol}) >= (${sql.param(input.cursor.createdAt, createdAtCol)}, ${input.cursor.id})`;
      }
      return sql`(${createdAtCol}, ${idCol}) <= (${sql.param(input.cursor.createdAt, createdAtCol)}, ${input.cursor.id})`;
    };

    // Filters on the caller's own archived/favourited state. Collaborative
    // lists also contain other users' bookmarks, whose state is private to
    // their owner and presented to the caller as not archived/favourited (see
    // Bookmark.asZBookmark), so filter them on that presented value instead of
    // the owner's column. Otherwise the filter would reveal the owner's state.
    const buildStateFilter = (
      column: typeof bookmarks.archived | typeof bookmarks.favourited,
      value: boolean | undefined,
      includesOthersBookmarks: boolean,
    ): SQL | undefined => {
      if (value === undefined) {
        return undefined;
      }
      if (!includesOthersBookmarks) {
        return eq(column, value);
      }
      return value
        ? and(eq(bookmarks.userId, ctx.user.id), eq(column, true))
        : or(ne(bookmarks.userId, ctx.user.id), eq(column, false));
    };

    // Build common filter conditions (archived, favourited, ids, smart list)
    const buildCommonFilters = (
      includesOthersBookmarks = false,
    ): (SQL | undefined)[] => [
      smartListCondition,
      buildStateFilter(
        bookmarks.archived,
        input.archived,
        includesOthersBookmarks,
      ),
      buildStateFilter(
        bookmarks.favourited,
        input.favourited,
        includesOthersBookmarks,
      ),
      input.ids ? inArray(bookmarks.id, input.ids) : undefined,
    ];

    // Build ORDER BY clause
    const buildOrderBy = () =>
      input.sortOrder === "asc"
        ? ([asc(bookmarks.createdAt), asc(bookmarks.id)] as const)
        : ([desc(bookmarks.createdAt), desc(bookmarks.id)] as const);

    // Choose query strategy based on filters
    // Strategy: Use the most selective filter as the driving table
    let sq;

    if (input.listId !== undefined) {
      // PATH: List filter - start from bookmarksInLists (more selective)
      // Access control is already verified by List.fromId() called above
      sq = ctx.db.$with("bookmarksSq").as(
        ctx.db
          .select(getTableColumns(bookmarks))
          .from(bookmarksInLists)
          .innerJoin(bookmarks, eq(bookmarks.id, bookmarksInLists.bookmarkId))
          .where(
            and(
              eq(bookmarksInLists.listId, input.listId),
              // Manual lists can be collaborative.
              ...buildCommonFilters(/* includesOthersBookmarks */ true),
              buildCursorCondition(bookmarks.createdAt, bookmarks.id),
            ),
          )
          .limit(input.limit + 1)
          .orderBy(...buildOrderBy()),
      );
    } else if (input.tagId !== undefined) {
      // PATH: Tag filter - start from tagsOnBookmarks (more selective)
      sq = ctx.db.$with("bookmarksSq").as(
        ctx.db
          .select(getTableColumns(bookmarks))
          .from(tagsOnBookmarks)
          .innerJoin(bookmarks, eq(bookmarks.id, tagsOnBookmarks.bookmarkId))
          .where(
            and(
              eq(tagsOnBookmarks.tagId, input.tagId),
              eq(bookmarks.userId, ctx.user.id), // Access control
              ...buildCommonFilters(),
              buildCursorCondition(bookmarks.createdAt, bookmarks.id),
            ),
          )
          .limit(input.limit + 1)
          .orderBy(...buildOrderBy()),
      );
    } else if (input.rssFeedId !== undefined) {
      // PATH: RSS feed filter - start from rssFeedImportsTable (more selective)
      sq = ctx.db.$with("bookmarksSq").as(
        ctx.db
          .select(getTableColumns(bookmarks))
          .from(rssFeedImportsTable)
          .innerJoin(
            bookmarks,
            eq(bookmarks.id, rssFeedImportsTable.bookmarkId),
          )
          .where(
            and(
              eq(rssFeedImportsTable.rssFeedId, input.rssFeedId),
              eq(bookmarks.userId, ctx.user.id), // Access control
              ...buildCommonFilters(),
              buildCursorCondition(bookmarks.createdAt, bookmarks.id),
            ),
          )
          .limit(input.limit + 1)
          .orderBy(...buildOrderBy()),
      );
    } else {
      // PATH: No list/tag/rssFeed filter - query bookmarks directly
      // Uses composite index: bookmarks_userId_lastSavedAt_id_idx (or archived/favourited variants)
      sq = ctx.db.$with("bookmarksSq").as(
        ctx.db
          .select()
          .from(bookmarks)
          .where(
            and(
              eq(bookmarks.userId, ctx.user.id),
              ...buildCommonFilters(),
              buildCursorCondition(bookmarks.createdAt, bookmarks.id),
            ),
          )
          .limit(input.limit + 1)
          .orderBy(...buildOrderBy()),
      );
    }

    // Only join the one-to-one content tables here. Tags and assets are
    // fetched separately below, as joining them too would repeat every
    // bookmark row (and its content) once per tag x asset pair.
    // The (potentially large) inline content is only read when requested.
    const contentColumn = (column: AnyColumn) =>
      sql<string | null>`${input.includeContent ? column : sql`NULL`}`;
    const results = await ctx.db
      .with(sq)
      .select({
        bookmarksSq: sq._.selectedFields,
        bookmarkLinks: {
          ...getTableColumns(bookmarkLinks),
          htmlContent: contentColumn(bookmarkLinks.htmlContent),
        },
        bookmarkTexts: getTableColumns(bookmarkTexts),
        bookmarkAssets: {
          ...getTableColumns(bookmarkAssets),
          content: contentColumn(bookmarkAssets.content),
        },
      })
      .from(sq)
      .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, sq.id))
      .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, sq.id))
      .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, sq.id));

    const bookmarksById = new Map<string, ZBookmark>();
    const linksById = new Map<
      string,
      (typeof results)[number]["bookmarkLinks"]
    >();
    for (const row of results) {
      const bookmarkId = row.bookmarksSq.id;
      if (!bookmarksById.has(bookmarkId)) {
        let content: ZBookmarkContent;
        if (row.bookmarkLinks) {
          content = {
            type: BookmarkTypes.LINK,
            url: row.bookmarkLinks.url,
            title: row.bookmarkLinks.title,
            description: row.bookmarkLinks.description,
            imageUrl: row.bookmarkLinks.imageUrl,
            favicon: row.bookmarkLinks.favicon,
            htmlContent: row.bookmarkLinks.contentAssetId
              ? null // Will be populated later from asset
              : (row.bookmarkLinks.htmlContent ?? null),
            contentAssetId: row.bookmarkLinks.contentAssetId,
            readerViewStatus: row.bookmarkLinks.readerViewStatus,
            readerViewScore: row.bookmarkLinks.readerViewScore,
            preferredPreview: getPreferredLinkPreview({
              readerViewStatus: row.bookmarkLinks.readerViewStatus,
              readerViewReasons: row.bookmarkLinks.readerViewReasons,
              crawlStatusCode: row.bookmarkLinks.crawlStatusCode,
              hasScreenshot: false, // Updated in the asset loop
            }),
            crawlStatus: row.bookmarkLinks.crawlStatus,
            crawledAt: row.bookmarkLinks.crawledAt,
            author: row.bookmarkLinks.author,
            publisher: row.bookmarkLinks.publisher,
            datePublished: row.bookmarkLinks.datePublished,
            dateModified: row.bookmarkLinks.dateModified,
          };
        } else if (row.bookmarkTexts) {
          content = {
            type: BookmarkTypes.TEXT,
            text: row.bookmarkTexts.text ?? "",
            sourceUrl: row.bookmarkTexts.sourceUrl ?? null,
          };
        } else if (row.bookmarkAssets) {
          content = {
            type: BookmarkTypes.ASSET,
            assetId: row.bookmarkAssets.assetId,
            assetType: row.bookmarkAssets.assetType,
            fileName: row.bookmarkAssets.fileName,
            sourceUrl: row.bookmarkAssets.sourceUrl ?? null,
            size: null, // This will get filled in the asset loop
            content: row.bookmarkAssets.content ?? null,
          };
        } else {
          content = {
            type: BookmarkTypes.UNKNOWN,
          };
        }
        bookmarksById.set(bookmarkId, {
          ...row.bookmarksSq,
          firstCreatedAt: row.bookmarksSq.dbCreatedAt,
          content,
          tags: [],
          assets: [],
        });
        linksById.set(bookmarkId, row.bookmarkLinks);
      }
    }

    // Match SQLite's BINARY collation on id (code-unit order equals UTF-8 byte
    // order for ASCII/BMP IDs) so the tie-breaker agrees with the SQL ORDER BY
    // and row-value cursor comparison.
    const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

    const bookmarksArr = Array.from(bookmarksById.values());
    bookmarksArr.sort((a, b) => {
      const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
      if (timeDiff !== 0) {
        return input.sortOrder === "asc" ? timeDiff : -timeDiff;
      }
      return input.sortOrder === "asc"
        ? compareIds(a.id, b.id)
        : compareIds(b.id, a.id);
    });

    // Slice off the sentinel row and compute nextCursor before loading tags,
    // assets, or external HTML content so we don't fetch data for the extra row.
    let nextCursor: ZCursor | null = null;
    if (bookmarksArr.length > input.limit) {
      const nextItem = bookmarksArr.pop()!;
      nextCursor = {
        id: nextItem.id,
        createdAt: nextItem.createdAt,
      };
    }

    const bookmarkIds = bookmarksArr.map((b) => b.id);
    const [tagRows, assetRows] =
      bookmarkIds.length > 0
        ? await Promise.all([
            ctx.db
              .select({
                bookmarkId: tagsOnBookmarks.bookmarkId,
                attachedBy: tagsOnBookmarks.attachedBy,
                tag: bookmarkTags,
              })
              .from(tagsOnBookmarks)
              .innerJoin(
                bookmarkTags,
                eq(tagsOnBookmarks.tagId, bookmarkTags.id),
              )
              .where(inArray(tagsOnBookmarks.bookmarkId, bookmarkIds)),
            ctx.db
              .select({
                bookmarkId: assets.bookmarkId,
                id: assets.id,
                assetType: assets.assetType,
                fileName: assets.fileName,
                size: assets.size,
              })
              .from(assets)
              .where(inArray(assets.bookmarkId, bookmarkIds)),
          ])
        : [[], []];

    for (const row of tagRows) {
      bookmarksById.get(row.bookmarkId)!.tags.push({
        ...row.tag,
        attachedBy: row.attachedBy,
      });
    }

    for (const asset of assetRows) {
      const bookmark = bookmarksById.get(asset.bookmarkId!)!;
      if (bookmark.content.type == BookmarkTypes.LINK) {
        const content = bookmark.content;
        const link = linksById.get(asset.bookmarkId!);
        invariant(
          link,
          "a link bookmark must have a corresponding bookmarkLinks row",
        );
        if (asset.assetType == AssetTypes.LINK_SCREENSHOT) {
          content.screenshotAssetId = asset.id;
          content.preferredPreview = getPreferredLinkPreview({
            readerViewStatus: link.readerViewStatus,
            readerViewReasons: link.readerViewReasons,
            crawlStatusCode: link.crawlStatusCode,
            hasScreenshot: true,
          });
        }
        if (asset.assetType == AssetTypes.LINK_PDF) {
          content.pdfAssetId = asset.id;
        }
        if (asset.assetType == AssetTypes.LINK_FULL_PAGE_ARCHIVE) {
          content.fullPageArchiveAssetId = asset.id;
        }
        if (asset.assetType == AssetTypes.LINK_BANNER_IMAGE) {
          content.imageAssetId = asset.id;
        }
        if (asset.assetType == AssetTypes.LINK_VIDEO) {
          content.videoAssetId = asset.id;
        }
        if (asset.assetType == AssetTypes.LINK_PRECRAWLED_ARCHIVE) {
          content.precrawledArchiveAssetId = asset.id;
        }
      }
      if (bookmark.content.type == BookmarkTypes.ASSET) {
        if (asset.id == bookmark.content.assetId) {
          // If this is the bookmark's main aset, caputure its size.
          bookmark.content.size = asset.size;
        }
      }
      bookmark.assets.push({
        id: asset.id,
        assetType: mapDBAssetTypeToUserType(asset.assetType),
        fileName: asset.fileName,
        size: asset.size,
      });
    }

    // Fetch HTML content from assets for bookmarks that have contentAssetId (large content)
    if (input.includeContent) {
      await Promise.all(
        bookmarksArr.map(async (bookmark) => {
          if (
            bookmark.content.type === BookmarkTypes.LINK &&
            bookmark.content.contentAssetId &&
            !bookmark.content.htmlContent // Only fetch if not already inline
          ) {
            try {
              const asset = await readAsset({
                userId: bookmark.userId,
                assetId: bookmark.content.contentAssetId,
              });
              bookmark.content.htmlContent = asset.asset.toString("utf8");
            } catch (error) {
              // If asset reading fails, keep htmlContent as null
              console.warn(
                `Failed to read HTML content asset ${bookmark.content.contentAssetId}:`,
                error,
              );
            }
          }
        }),
      );
    }

    bookmarksArr.forEach((b) => {
      b.tags.sort((a, b) =>
        a.attachedBy === "ai" ? 1 : b.attachedBy === "ai" ? -1 : 0,
      );
    });

    return {
      bookmarks: bookmarksArr.map((b) => Bookmark.fromData(ctx, b)),
      nextCursor,
    };
  }

  asZBookmark(): ZBookmark {
    if (this.bookmark.userId === this.ctx.user.id) {
      return this.bookmark;
    }

    // Collaborators shouldn't see owner-specific state such as favourites,
    // archived flag, or personal notes.
    return {
      ...this.bookmark,
      archived: false,
      favourited: false,
      note: null,
    };
  }

  asReadableContent(
    format: ZBookmarkReadableContentFormat,
  ): ZBookmarkReadableContent {
    let content: string;
    switch (this.bookmark.content.type) {
      case BookmarkTypes.LINK: {
        const htmlContent = this.bookmark.content.htmlContent ?? "";
        content =
          format === "markdown"
            ? turndownService.turndown(htmlContent)
            : htmlToPlainText(htmlContent);
        break;
      }
      case BookmarkTypes.TEXT:
        content = this.bookmark.content.text;
        break;
      case BookmarkTypes.ASSET:
        content = this.bookmark.content.content ?? "";
        break;
      default:
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Bookmark has an unknown content type",
        });
    }

    content = content.replace(/\r\n?/g, "\n").trim();
    const contentVersion = `sha256:${createHash("sha256")
      .update(format)
      .update("\0")
      .update(content)
      .digest("hex")}`;

    return {
      bookmarkId: this.bookmark.id,
      bookmarkType: this.bookmark.content.type,
      format,
      content,
      contentVersion,
    };
  }

  asPublicBookmark(): ZPublicBookmark {
    const getPublicSignedAssetUrl = (assetId: string) => {
      // Tokens will expire in 1 hour and will have a grace period of 15mins
      return Asset.getPublicSignedAssetUrl(
        assetId,
        this.bookmark.userId,
        getAlignedExpiry(3600, 900),
      );
    };
    const getContent = (
      content: ZBookmarkContent,
    ): ZPublicBookmark["content"] => {
      switch (content.type) {
        case BookmarkTypes.LINK: {
          return {
            type: BookmarkTypes.LINK,
            url: content.url,
          };
        }
        case BookmarkTypes.TEXT: {
          return {
            type: BookmarkTypes.TEXT,
            text: content.text,
          };
        }
        case BookmarkTypes.ASSET: {
          return {
            type: BookmarkTypes.ASSET,
            assetType: content.assetType,
            assetId: content.assetId,
            assetUrl: getPublicSignedAssetUrl(content.assetId),
            fileName: content.fileName,
            sourceUrl: content.sourceUrl,
          };
        }
        default: {
          throw new Error("Unknown bookmark content type");
        }
      }
    };

    const getBannerImageUrl = (content: ZBookmarkContent): string | null => {
      switch (content.type) {
        case BookmarkTypes.LINK: {
          const assetIdOrUrl = getBookmarkLinkAssetIdOrUrl(content);
          if (!assetIdOrUrl) {
            return null;
          }
          if (assetIdOrUrl.localAsset) {
            return getPublicSignedAssetUrl(assetIdOrUrl.assetId);
          } else {
            return assetIdOrUrl.url;
          }
        }
        case BookmarkTypes.TEXT: {
          return null;
        }
        case BookmarkTypes.ASSET: {
          switch (content.assetType) {
            case "image":
              return `${getPublicSignedAssetUrl(content.assetId)}`;
            case "pdf": {
              const screenshotAssetId = this.bookmark.assets.find(
                (r) => r.assetType === "assetScreenshot",
              )?.id;
              if (!screenshotAssetId) {
                return null;
              }
              return getPublicSignedAssetUrl(screenshotAssetId);
            }
            default: {
              const _exhaustiveCheck: never = content.assetType;
              return null;
            }
          }
        }
        default: {
          throw new Error("Unknown bookmark content type");
        }
      }
    };

    // WARNING: Everything below is exposed in the public APIs, don't use spreads!
    return {
      id: this.bookmark.id,
      createdAt: this.bookmark.createdAt,
      modifiedAt: this.bookmark.modifiedAt,
      title: getBookmarkTitle(this.bookmark),
      tags: this.bookmark.tags.map((t) => t.name),
      content: getContent(this.bookmark.content),
      bannerImageUrl: getBannerImageUrl(this.bookmark.content),
    };
  }

  static async getBookmarkHtmlContent(
    {
      contentAssetId,
      htmlContent,
    }: {
      contentAssetId: string | null;
      htmlContent: string | null;
    },
    userId: string,
  ): Promise<string | null> {
    if (contentAssetId) {
      // Read large HTML content from asset
      const asset = await readAsset({
        userId,
        assetId: contentAssetId,
      });
      return asset.asset.toString("utf8");
    } else if (htmlContent) {
      return htmlContent;
    }
    return null;
  }

  static async getBookmarkPlainTextContent(
    {
      contentAssetId,
      htmlContent,
    }: {
      contentAssetId: string | null;
      htmlContent: string | null;
    },
    userId: string,
  ): Promise<string | null> {
    const content = await this.getBookmarkHtmlContent(
      {
        contentAssetId,
        htmlContent,
      },
      userId,
    );
    if (!content) {
      return null;
    }
    return htmlToPlainText(content);
  }

  private async cleanupAssets() {
    const assetIds: Set<string> = new Set<string>(
      this.bookmark.assets.map((a) => a.id),
    );
    // Todo: Remove when the bookmark asset is also in the assets table
    if (this.bookmark.content.type == BookmarkTypes.ASSET) {
      assetIds.add(this.bookmark.content.assetId);
    }
    await Promise.all(
      Array.from(assetIds).map((assetId) =>
        deleteAsset({ userId: this.bookmark.userId, assetId }),
      ),
    );
  }

  async delete() {
    this.ensureOwnership();
    const deleted = await this.ctx.db
      .delete(bookmarks)
      .where(
        and(
          eq(bookmarks.userId, this.ctx.user.id),
          eq(bookmarks.id, this.bookmark.id),
        ),
      )
      .returning({ id: bookmarks.id });

    await SearchIndexingQueue.enqueue(
      {
        bookmarkId: this.bookmark.id,
        type: "delete",
        userId: this.bookmark.userId,
      },
      {
        groupId: this.ctx.user.id,
      },
    );
    await EmbeddingsQueue.enqueue(
      {
        bookmarkId: this.bookmark.id,
        type: "delete",
        userId: this.bookmark.userId,
      },
      {
        groupId: this.ctx.user.id,
      },
    );

    const webhookService = new WebhooksService(this.ctx.db);
    await webhookService.triggerWebhook(
      this.bookmark.id,
      "deleted",
      this.bookmark.userId,
      {
        groupId: this.ctx.user.id,
      },
    );
    if (deleted.length > 0) {
      await this.cleanupAssets();
    }
  }
}
