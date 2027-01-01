import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  notExists,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import type { ZAttachedByEnum } from "@karakeep/shared/types/tags";
import { ciLike, isUniqueConstraintError } from "@karakeep/db";
import { bookmarkTags, tagsOnBookmarks } from "@karakeep/db/schema";
import { triggerSearchReindex } from "@karakeep/shared-server";
import {
  zCreateTagRequestSchema,
  zGetTagResponseSchema,
  zTagBasicSchema,
  zUpdateTagRequestSchema,
} from "@karakeep/shared/types/tags";
import { switchCase } from "@karakeep/shared/utils/switch";

import { AuthedContext } from "..";

export class Tag {
  constructor(
    protected ctx: AuthedContext,
    public tag: typeof bookmarkTags.$inferSelect,
  ) {}

  static async fromId(ctx: AuthedContext, id: string): Promise<Tag> {
    const tag = await ctx.db.query.bookmarkTags.findFirst({
      where: eq(bookmarkTags.id, id),
    });

    if (!tag) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Tag not found",
      });
    }

    // If it exists but belongs to another user, throw forbidden error
    if (tag.userId !== ctx.user.id) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "User is not allowed to access resource",
      });
    }

    return new Tag(ctx, tag);
  }

  static async create(
    ctx: AuthedContext,
    input: z.infer<typeof zCreateTagRequestSchema>,
  ): Promise<Tag> {
    try {
      const [result] = await ctx.db
        .insert(bookmarkTags)
        .values({
          name: input.name,
          userId: ctx.user.id,
        })
        .returning();

      return new Tag(ctx, result);
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Tag name already exists for this user.",
        });
      }
      throw e;
    }
  }

  static async getAll(
    ctx: AuthedContext,
    opts: {
      nameContains?: string;
      ids?: string[];
      attachedBy?: "ai" | "human" | "none";
      sortBy?: "name" | "usage" | "relevance";
      pagination?: {
        page: number;
        limit: number;
      };
    } = {},
  ) {
    const sortBy = opts.sortBy ?? "usage";
    const baseConditions = [
      eq(bookmarkTags.userId, ctx.user.id),
      opts.nameContains
        ? ciLike(bookmarkTags.name, `%${opts.nameContains}%`)
        : undefined,
      opts.ids && opts.ids.length > 0
        ? inArray(bookmarkTags.id, opts.ids)
        : undefined,
    ];
    const relevanceOrderBy = [
      desc(sql<number>`
      CASE
        WHEN lower(${opts.nameContains ?? ""}) = lower(${bookmarkTags.name}) THEN 2
        WHEN ${ciLike(bookmarkTags.name, opts.nameContains ? opts.nameContains + "%" : "")} THEN 1
        ELSE 0
      END`),
      asc(sql<number>`length(${bookmarkTags.name})`),
    ];

    if (opts.attachedBy === "none") {
      // Fast path for unused tags: avoids joining and aggregating all
      // tagsOnBookmarks rows just to discard every used tag.
      const qSql = ctx.db
        .select({
          id: bookmarkTags.id,
          name: bookmarkTags.name,
        })
        .from(bookmarkTags)
        .where(
          and(
            ...baseConditions,
            notExists(
              ctx.db
                .select({ one: sql`1` })
                .from(tagsOnBookmarks)
                .where(eq(tagsOnBookmarks.tagId, bookmarkTags.id)),
            ),
          ),
        )
        .orderBy(
          ...switchCase(sortBy, {
            name: [asc(sql`lower(${bookmarkTags.name})`)],
            // All unused tags have 0 bookmarks; ordering by id uses
            // bookmarkTags_userId_id_idx (no temp B-tree) and keeps pagination stable.
            usage: [asc(bookmarkTags.id)],
            relevance: relevanceOrderBy,
          }),
        );

      if (opts.pagination) {
        qSql.offset(opts.pagination.page * opts.pagination.limit);
        qSql.limit(opts.pagination.limit + 1);
      }
      const tags = await qSql;

      let nextCursor = null;
      if (opts.pagination && tags.length > opts.pagination.limit) {
        tags.pop();
        nextCursor = {
          page: opts.pagination.page + 1,
        };
      }

      return {
        tags: tags.map((t) => ({
          id: t.id,
          name: t.name,
          numBookmarks: 0,
          numBookmarksByAttachedType: {
            ai: 0,
            human: 0,
          },
        })),
        nextCursor,
      };
    }

    const countAi = sql<number>`
      SUM(CASE WHEN ${tagsOnBookmarks.attachedBy} = 'ai' THEN 1 ELSE 0 END)
    `.mapWith(Number);
    const countHuman = sql<number>`
      SUM(CASE WHEN ${tagsOnBookmarks.attachedBy} = 'human' THEN 1 ELSE 0 END)
    `.mapWith(Number);
    // Count only matched right rows; will be 0 when there are none
    const countAny = sql<number>`COUNT(${tagsOnBookmarks.tagId})`.mapWith(
      Number,
    );
    const qSql = ctx.db
      .select({
        id: bookmarkTags.id,
        name: bookmarkTags.name,
        countAttachedByAi: countAi.as("countAttachedByAi"),
        countAttachedByHuman: countHuman.as("countAttachedByHuman"),
        count: countAny.as("count"),
      })
      .from(bookmarkTags)
      .leftJoin(tagsOnBookmarks, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
      .where(and(...baseConditions))
      .groupBy(bookmarkTags.id, bookmarkTags.name)
      .orderBy(
        ...switchCase(sortBy, {
          name: [asc(sql`lower(${bookmarkTags.name})`)],
          usage: [desc(sql`count`)],
          relevance: relevanceOrderBy,
        }),
      )
      .having(
        opts.attachedBy
          ? switchCase(opts.attachedBy, {
              ai: and(eq(countHuman, 0), gt(countAi, 0)),
              human: gt(countHuman, 0),
            })
          : undefined,
      );

    if (opts.pagination) {
      qSql.offset(opts.pagination.page * opts.pagination.limit);
      qSql.limit(opts.pagination.limit + 1);
    }
    const tags = await qSql;

    let nextCursor = null;
    if (opts.pagination) {
      if (tags.length > opts.pagination.limit) {
        tags.pop();
        nextCursor = {
          page: opts.pagination.page + 1,
        };
      }
    }

    return {
      tags: tags.map((t) => ({
        id: t.id,
        name: t.name,
        numBookmarks: t.count,
        numBookmarksByAttachedType: {
          ai: t.countAttachedByAi,
          human: t.countAttachedByHuman,
        },
      })),
      nextCursor,
    };
  }

  static async deleteUnused(ctx: AuthedContext): Promise<number> {
    const res = await ctx.db
      .delete(bookmarkTags)
      .where(
        and(
          eq(bookmarkTags.userId, ctx.user.id),
          notExists(
            ctx.db
              .select({ id: tagsOnBookmarks.tagId })
              .from(tagsOnBookmarks)
              .where(eq(tagsOnBookmarks.tagId, bookmarkTags.id)),
          ),
        ),
      )
      .returning({ id: bookmarkTags.id });
    return res.length;
  }

  static async merge(
    ctx: AuthedContext,
    input: {
      intoTagId: string;
      fromTagIds: string[];
    },
  ): Promise<{
    mergedIntoTagId: string;
    deletedTags: string[];
  }> {
    const requestedTags = new Set([input.intoTagId, ...input.fromTagIds]);
    if (requestedTags.size === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "No tags provided",
      });
    }
    if (input.fromTagIds.includes(input.intoTagId)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Cannot merge tag into itself",
      });
    }

    const affectedTags = await ctx.db.query.bookmarkTags.findMany({
      where: and(
        eq(bookmarkTags.userId, ctx.user.id),
        inArray(bookmarkTags.id, [...requestedTags]),
      ),
      columns: {
        id: true,
        userId: true,
      },
    });

    if (affectedTags.some((t) => t.userId !== ctx.user.id)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "User is not allowed to access resource",
      });
    }
    if (affectedTags.length !== requestedTags.size) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "One or more tags not found",
      });
    }

    const { deletedTags, affectedBookmarks } = await ctx.db.transaction(
      (trx) => {
        const inFromTags = inArray(tagsOnBookmarks.tagId, input.fromTagIds);

        // Copied within SQLite, as large tags would exceed its limit on the
        // number of variables in a query.
        trx
          .insert(tagsOnBookmarks)
          .select(
            trx
              .select({
                bookmarkId: tagsOnBookmarks.bookmarkId,
                tagId: sql<string>`${input.intoTagId}`.as("tagId"),
                attachedAt: tagsOnBookmarks.attachedAt,
                attachedBy: tagsOnBookmarks.attachedBy,
              })
              .from(tagsOnBookmarks)
              .where(inFromTags),
          )
          .onConflictDoNothing()
          .run();

        const unlinked = trx
          .delete(tagsOnBookmarks)
          .where(inFromTags)
          .returning({ bookmarkId: tagsOnBookmarks.bookmarkId })
          .all();

        const deletedTags = trx
          .delete(bookmarkTags)
          .where(
            and(
              inArray(bookmarkTags.id, input.fromTagIds),
              eq(bookmarkTags.userId, ctx.user.id),
            ),
          )
          .returning({ id: bookmarkTags.id })
          .all();

        return {
          deletedTags,
          affectedBookmarks: unlinked.map((u) => u.bookmarkId),
        };
      },
    );

    try {
      await Promise.all(
        affectedBookmarks.map((id) =>
          triggerSearchReindex(id, {
            groupId: ctx.user.id,
          }),
        ),
      );
    } catch (e) {
      console.error("Failed to reindex affected bookmarks", e);
    }

    return {
      deletedTags: deletedTags.map((t) => t.id),
      mergedIntoTagId: input.intoTagId,
    };
  }

  async delete(): Promise<void> {
    const affectedBookmarks = await this.ctx.db
      .select({
        bookmarkId: tagsOnBookmarks.bookmarkId,
      })
      .from(tagsOnBookmarks)
      .where(eq(tagsOnBookmarks.tagId, this.tag.id));

    const res = await this.ctx.db
      .delete(bookmarkTags)
      .where(
        and(
          eq(bookmarkTags.id, this.tag.id),
          eq(bookmarkTags.userId, this.ctx.user.id),
        ),
      )
      .returning({ id: bookmarkTags.id });

    if (res.length === 0) {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    await Promise.all(
      affectedBookmarks.map(({ bookmarkId }) =>
        triggerSearchReindex(bookmarkId, {
          groupId: this.ctx.user.id,
        }),
      ),
    );
  }

  async update(input: z.infer<typeof zUpdateTagRequestSchema>): Promise<void> {
    try {
      const result = await this.ctx.db
        .update(bookmarkTags)
        .set({
          name: input.name,
        })
        .where(
          and(
            eq(bookmarkTags.id, this.tag.id),
            eq(bookmarkTags.userId, this.ctx.user.id),
          ),
        )
        .returning();

      if (result.length === 0) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      this.tag = result[0];

      try {
        const affectedBookmarks =
          await this.ctx.db.query.tagsOnBookmarks.findMany({
            where: eq(tagsOnBookmarks.tagId, this.tag.id),
            columns: {
              bookmarkId: true,
            },
          });
        await Promise.all(
          affectedBookmarks
            .map((b) => b.bookmarkId)
            .map((id) =>
              triggerSearchReindex(id, { groupId: this.ctx.user.id }),
            ),
        );
      } catch (e) {
        console.error("Failed to reindex affected bookmarks", e);
      }
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Tag name already exists. You might want to consider a merge instead.",
        });
      }
      throw e;
    }
  }

  static _aggregateStats(
    res: { attachedBy: "ai" | "human" | null; count: number }[],
  ) {
    const numBookmarksByAttachedType = res.reduce<
      Record<ZAttachedByEnum, number>
    >(
      (acc, curr) => {
        if (curr.attachedBy) {
          acc[curr.attachedBy] += curr.count;
        }
        return acc;
      },
      { ai: 0, human: 0 },
    );
    return {
      numBookmarks:
        numBookmarksByAttachedType.ai + numBookmarksByAttachedType.human,
      numBookmarksByAttachedType,
    };
  }

  async getStats(): Promise<z.infer<typeof zGetTagResponseSchema>> {
    const res = await this.ctx.db
      .select({
        id: bookmarkTags.id,
        name: bookmarkTags.name,
        attachedBy: tagsOnBookmarks.attachedBy,
        count: count(),
      })
      .from(bookmarkTags)
      .leftJoin(tagsOnBookmarks, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
      .where(
        and(
          eq(bookmarkTags.id, this.tag.id),
          eq(bookmarkTags.userId, this.ctx.user.id),
        ),
      )
      .groupBy(tagsOnBookmarks.attachedBy);

    if (res.length === 0) {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return {
      id: res[0].id,
      name: res[0].name,
      ...Tag._aggregateStats(res),
    };
  }

  asBasicTag(): z.infer<typeof zTagBasicSchema> {
    return {
      id: this.tag.id,
      name: this.tag.name,
    };
  }
}
