import { and, eq } from "drizzle-orm";

import { db as globalDb, DB } from "@karakeep/db";
import { bookmarks, tagsOnBookmarks } from "@karakeep/db/schema";
import {
  buildCrawlIdempotencyKey,
  LowPriorityCrawlerQueue,
  QueuePriority,
  SearchIndexingQueue,
} from "@karakeep/shared-server";
import { EnqueueOptions } from "@karakeep/shared/queueing";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import {
  RuleEngineAction,
  RuleEngineCondition,
  RuleEngineEvent,
  RuleEngineRule,
} from "@karakeep/shared/types/rules";

import { AuthedContext } from "..";
import { List } from "../models/lists";
import { RuleEngineRuleModel } from "../models/rules";
import { doesEventMatchRule, triggerRuleEngineOnEvent } from "./ruleEvents";

async function fetchBookmark(db: AuthedContext["db"], bookmarkId: string) {
  return await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: {
        columns: {
          url: true,
          title: true,
        },
      },
      text: true,
      asset: true,
      tagsOnBookmarks: true,
      rssFeeds: {
        columns: {
          rssFeedId: true,
        },
      },
    },
  });
}

type ReturnedBookmark = NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>;

export interface RuleEngineEvaluationResult {
  type: "success" | "failure";
  ruleId: string;
  message: string;
}

export class RuleEngine {
  private constructor(
    private ctx: AuthedContext,
    private bookmark: ReturnedBookmark,
    private rules: RuleEngineRule[],
  ) {}

  private get bookmarkTitle(): string {
    return (
      this.bookmark.title ??
      (this.bookmark.type === BookmarkTypes.LINK
        ? this.bookmark.link?.title
        : "") ??
      ""
    );
  }

  static doesEventMatchRule(
    ruleEvent: RuleEngineRule["event"],
    event: RuleEngineEvent,
  ) {
    return doesEventMatchRule(ruleEvent, event);
  }

  /**
   * Checks whether any enabled rule for the given user matches any of the events,
   * and only then enqueues the job to the rule engine queue.
   */
  static async triggerOnEvent(
    userId: string,
    bookmarkId: string,
    events: RuleEngineEvent[],
    opts?: EnqueueOptions,
    db: DB = globalDb,
  ): Promise<void> {
    return triggerRuleEngineOnEvent(userId, bookmarkId, events, opts, db);
  }

  static async forBookmark(
    ctx: AuthedContext,
    bookmarkId: string,
  ): Promise<RuleEngine | null> {
    const [bookmark, rules] = await Promise.all([
      fetchBookmark(ctx.db, bookmarkId),
      RuleEngineRuleModel.getAll(ctx),
    ]);
    if (!bookmark) {
      return null;
    }
    return new RuleEngine(
      ctx,
      bookmark,
      rules.map((r) => r.rule),
    );
  }

  doesBookmarkMatchConditions(condition: RuleEngineCondition): boolean {
    switch (condition.type) {
      case "alwaysTrue": {
        return true;
      }
      case "urlContains": {
        return (this.bookmark.link?.url ?? "").includes(condition.str);
      }
      case "urlDoesNotContain": {
        return (
          this.bookmark.type == BookmarkTypes.LINK &&
          !(this.bookmark.link?.url ?? "").includes(condition.str)
        );
      }
      case "titleContains": {
        return this.bookmarkTitle.includes(condition.str);
      }
      case "titleDoesNotContain": {
        return !this.bookmarkTitle.includes(condition.str);
      }
      case "importedFromFeed": {
        return this.bookmark.rssFeeds.some(
          (f) => f.rssFeedId === condition.feedId,
        );
      }
      case "bookmarkTypeIs": {
        return this.bookmark.type === condition.bookmarkType;
      }
      case "bookmarkSourceIs": {
        return this.bookmark.source === condition.source;
      }
      case "hasTag": {
        return this.bookmark.tagsOnBookmarks.some(
          (t) => t.tagId === condition.tagId,
        );
      }
      case "isFavourited": {
        return this.bookmark.favourited;
      }
      case "isArchived": {
        return this.bookmark.archived;
      }
      case "and": {
        return condition.conditions.every((c) =>
          this.doesBookmarkMatchConditions(c),
        );
      }
      case "or": {
        return condition.conditions.some((c) =>
          this.doesBookmarkMatchConditions(c),
        );
      }
      default: {
        const _exhaustiveCheck: never = condition;
        return false;
      }
    }
  }

  async evaluateRule(
    rule: RuleEngineRule,
    event: RuleEngineEvent,
  ): Promise<RuleEngineEvaluationResult[]> {
    if (!rule.enabled) {
      return [];
    }
    if (!RuleEngine.doesEventMatchRule(rule.event, event)) {
      return [];
    }
    if (!this.doesBookmarkMatchConditions(rule.condition)) {
      return [];
    }
    const results = await Promise.allSettled(
      rule.actions.map((action) => this.executeAction(action)),
    );
    return results.map((result) => {
      if (result.status === "fulfilled") {
        return {
          type: "success",
          ruleId: rule.id,
          message: result.value,
        };
      } else {
        return {
          type: "failure",
          ruleId: rule.id,
          message: (result.reason as Error).message,
        };
      }
    });
  }

  /**
   * Unlike triggerSearchReindex, this doesn't set an idempotency key. The change
   * that triggered the rule queues a reindex too, which is often already running
   * with the old tags by now, and this one would be dropped as its duplicate.
   */
  private async reindexBookmark() {
    await SearchIndexingQueue.enqueue(
      { bookmarkId: this.bookmark.id, type: "index" },
      { groupId: this.bookmark.userId },
    );
  }

  async executeAction(action: RuleEngineAction): Promise<string> {
    switch (action.type) {
      case "addTag": {
        const added = await this.ctx.db
          .insert(tagsOnBookmarks)
          .values([
            {
              attachedBy: "human",
              bookmarkId: this.bookmark.id,
              tagId: action.tagId,
            },
          ])
          .onConflictDoNothing()
          .returning({ tagId: tagsOnBookmarks.tagId });
        if (added.length > 0) {
          await this.reindexBookmark();
        }
        return `Added tag ${action.tagId}`;
      }
      case "removeTag": {
        const removed = await this.ctx.db
          .delete(tagsOnBookmarks)
          .where(
            and(
              eq(tagsOnBookmarks.tagId, action.tagId),
              eq(tagsOnBookmarks.bookmarkId, this.bookmark.id),
            ),
          )
          .returning({ tagId: tagsOnBookmarks.tagId });
        if (removed.length > 0) {
          await this.reindexBookmark();
        }
        return `Removed tag ${action.tagId}`;
      }
      case "addToList": {
        const list = await List.fromId(this.ctx, action.listId);
        await list.addBookmark(this.bookmark.id);
        return `Added to list ${action.listId}`;
      }
      case "removeFromList": {
        const list = await List.fromId(this.ctx, action.listId);
        await list.removeBookmark(this.bookmark.id);
        return `Removed from list ${action.listId}`;
      }
      case "downloadFullPageArchive": {
        const payload = {
          bookmarkId: this.bookmark.id,
          archiveFullPage: true,
          offlineCopiesOnly: true,
        };
        await LowPriorityCrawlerQueue.enqueue(payload, {
          groupId: this.bookmark.userId,
          priority: QueuePriority.Low,
          idempotencyKey: buildCrawlIdempotencyKey(payload),
        });
        return `Enqueued full page archive`;
      }
      case "favouriteBookmark": {
        await this.ctx.db
          .update(bookmarks)
          .set({
            favourited: true,
          })
          .where(eq(bookmarks.id, this.bookmark.id));
        return `Marked as favourited`;
      }
      case "archiveBookmark": {
        await this.ctx.db
          .update(bookmarks)
          .set({
            archived: true,
          })
          .where(eq(bookmarks.id, this.bookmark.id));
        return `Marked as archived`;
      }
      default: {
        const _exhaustiveCheck: never = action;
        return "";
      }
    }
  }

  async onEvent(event: RuleEngineEvent): Promise<RuleEngineEvaluationResult[]> {
    const results = await Promise.all(
      this.rules.map((rule) => this.evaluateRule(rule, event)),
    );
    return results.flat();
  }
}
