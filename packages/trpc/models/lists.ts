import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  inArray,
  notInArray,
  or,
  SQL,
  sql,
} from "drizzle-orm";
import invariant from "tiny-invariant";
import { z } from "zod";

import {
  isUniqueConstraintError,
  KarakeepDBTransaction,
  sqlFalse,
} from "@karakeep/db";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarkLists,
  bookmarks,
  bookmarksInLists,
  bookmarkTags,
  bookmarkTexts,
  listCollaborators,
  ruleEngineRulesTable,
  tagsOnBookmarks,
  users,
} from "@karakeep/db/schema";
import { parseSearchQuery } from "@karakeep/shared/searchQueryParser";
import { ZSortOrder } from "@karakeep/shared/types/bookmarks";
import {
  ZBookmarkList,
  zEditBookmarkListSchemaWithValidation,
  zNewBookmarkListSchema,
} from "@karakeep/shared/types/lists";
import { ZCursor } from "@karakeep/shared/types/pagination";
import { getTextDisplayTitle } from "@karakeep/shared/utils/bookmarkUtils";
import { switchCase } from "@karakeep/shared/utils/switch";

import { AuthedContext, Context } from "..";
import { buildImpersonatingAuthedContext } from "../lib/impersonate";
import { RuleEngine } from "../lib/ruleEngine";
import {
  BookmarkConditionOptions,
  getBookmarksConditionFromMatcher,
} from "../lib/search";
import { Bookmark } from "./bookmarks";
import { ListInvitation } from "./listInvitations";
import { zRuleEngineRuleEventSchema } from "@karakeep/shared/types/rules";

interface ListCollaboratorEntry {
  membershipId: string;
}

type ListSizeDescriptor =
  | { id: string; type: "manual" }
  | { id: string; type: "smart"; query: string | null };

export abstract class List {
  protected constructor(
    protected ctx: AuthedContext,
    protected list: ZBookmarkList & { userId: string },
  ) {}

  get id() {
    return this.list.id;
  }

  asZBookmarkList() {
    if (this.list.userId === this.ctx.user.id) {
      return this.list;
    }

    // There's some privacy implications here, so we need to think twice
    // about the values that we return.
    return {
      id: this.list.id,
      name: this.list.name,
      description: this.list.description,
      userId: this.list.userId,
      icon: this.list.icon,
      type: this.list.type,
      query: this.list.query,
      userRole: this.list.userRole,
      hasCollaborators: this.list.hasCollaborators,

      // Hide parentId as it is not relevant to the user
      parentId: null,
      // Hide whether the list is public or not.
      public: false,
    };
  }

  private static fromData(
    ctx: AuthedContext,
    data: ZBookmarkList & { userId: string },
    collaboratorEntry: ListCollaboratorEntry | null,
  ) {
    if (data.type === "smart") {
      return new SmartList(ctx, data);
    } else {
      return new ManualList(ctx, data, collaboratorEntry);
    }
  }

  static async fromId(
    ctx: AuthedContext,
    id: string,
  ): Promise<ManualList | SmartList> {
    // First try to find the list owned by the user
    let list = await (async (): Promise<
      (ZBookmarkList & { userId: string }) | undefined
    > => {
      const l = await ctx.db.query.bookmarkLists.findFirst({
        columns: {
          rssToken: false,
        },
        where: and(
          eq(bookmarkLists.id, id),
          eq(bookmarkLists.userId, ctx.user.id),
        ),
        with: {
          collaborators: {
            columns: {
              id: true,
            },
            limit: 1,
          },
        },
      });
      return l
        ? {
            ...l,
            userRole: "owner",
            hasCollaborators: l.collaborators.length > 0,
          }
        : l;
    })();

    // If not found, check if the user is a collaborator
    let collaboratorEntry: ListCollaboratorEntry | null = null;
    if (!list) {
      const collaborator = await ctx.db.query.listCollaborators.findFirst({
        where: and(
          eq(listCollaborators.listId, id),
          eq(listCollaborators.userId, ctx.user.id),
        ),
        with: {
          list: {
            columns: {
              rssToken: false,
            },
          },
        },
      });

      if (collaborator) {
        list = {
          ...collaborator.list,
          userRole: collaborator.role,
          hasCollaborators: true, // If you're a collaborator, the list has collaborators
        };
        collaboratorEntry = {
          membershipId: collaborator.id,
        };
      }
    }

    if (!list) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "List not found",
      });
    }
    if (list.type === "smart") {
      return new SmartList(ctx, list);
    } else {
      return new ManualList(ctx, list, collaboratorEntry);
    }
  }

  private static async getPublicList(
    ctx: Context,
    listId: string,
    token: string | null,
  ) {
    const listdb = await ctx.db.query.bookmarkLists.findFirst({
      where: and(
        eq(bookmarkLists.id, listId),
        or(
          eq(bookmarkLists.public, true),
          token !== null ? eq(bookmarkLists.rssToken, token) : undefined,
        ),
      ),
      with: {
        user: {
          columns: {
            name: true,
          },
        },
      },
    });
    if (!listdb) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "List not found",
      });
    }
    return listdb;
  }

  static async getPublicListMetadata(
    ctx: Context,
    listId: string,
    token: string | null,
  ) {
    const listdb = await this.getPublicList(ctx, listId, token);
    return {
      userId: listdb.userId,
      name: listdb.name,
      description: listdb.description,
      icon: listdb.icon,
      ownerName: listdb.user.name,
    };
  }

  static async getPublicListContents(
    ctx: Context,
    listId: string,
    token: string | null,
    pagination: {
      limit: number;
      order: Exclude<ZSortOrder, "relevance">;
      cursor: ZCursor | null | undefined;
    },
  ) {
    const listdb = await this.getPublicList(ctx, listId, token);

    // The token here acts as an authed context, so we can create
    // an impersonating context for the list owner as long as
    // we don't leak the context.
    const authedCtx = await buildImpersonatingAuthedContext(
      listdb.userId,
      ctx.db,
    );
    const listObj = List.fromData(
      authedCtx,
      {
        ...listdb,
        userRole: "public",
        hasCollaborators: false, // Public lists don't expose collaborators
      },
      null,
    );
    const numItems = await listObj.getSize();
    const list = listObj.asZBookmarkList();

    // Filtering by listId instead of by ids, because the ids path is scoped to
    // the list owner and would hide the bookmarks added by collaborators.
    const bookmarks = await Bookmark.loadMulti(authedCtx, {
      listId: listObj.id,
      includeContent: false,
      limit: pagination.limit,
      sortOrder: pagination.order,
      cursor: pagination.cursor,
    });

    return {
      list: {
        icon: list.icon,
        name: list.name,
        description: list.description,
        ownerName: listdb.user.name,
        numItems,
      },
      bookmarks: bookmarks.bookmarks.map((b) => b.asPublicBookmark()),
      nextCursor: bookmarks.nextCursor,
    };
  }

  /**
   * Ensures that the parent is a list owned by the user, and that
   * making it the parent of `listId` doesn't introduce a cycle in the
   * hierarchy. Must run in the same transaction as the write it guards.
   */
  private static ensureValidParent(
    tx: KarakeepDBTransaction,
    userId: string,
    parentId: string,
    listId?: string,
  ) {
    const lists = tx
      .select({ id: bookmarkLists.id, parentId: bookmarkLists.parentId })
      .from(bookmarkLists)
      .where(eq(bookmarkLists.userId, userId))
      .all();
    const parentById = new Map(lists.map((l) => [l.id, l.parentId]));
    // Keeping the current parent can't introduce a new cycle. Skipping the
    // check also keeps lists with legacy parent links editable.
    if (listId && parentById.get(listId) === parentId) {
      return;
    }
    if (!parentById.has(parentId)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Parent list not found",
      });
    }
    // Walk up the ancestors of the new parent. The visited set guards
    // against cycles that might already exist in the data.
    const visited = new Set<string>();
    let current: string | null | undefined = parentId;
    while (current && !visited.has(current)) {
      if (current === listId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "A list can't be nested under one of its descendants",
        });
      }
      visited.add(current);
      current = parentById.get(current);
    }
  }

  static async create(
    ctx: AuthedContext,
    input: z.infer<typeof zNewBookmarkListSchema>,
  ): Promise<ManualList | SmartList> {
    const result = await ctx.db.transaction(
      (tx) => {
        if (input.parentId) {
          this.ensureValidParent(tx, ctx.user.id, input.parentId);
        }
        return tx
          .insert(bookmarkLists)
          .values({
            name: input.name,
            description: input.description,
            icon: input.icon,
            userId: ctx.user.id,
            parentId: input.parentId,
            type: input.type,
            query: input.query,
          })
          .returning()
          .get();
      },
      { behavior: "immediate" },
    );
    return this.fromData(
      ctx,
      {
        ...result,
        userRole: "owner",
        hasCollaborators: false, // Newly created lists have no collaborators
      },
      null,
    );
  }

  static async getAll(ctx: AuthedContext) {
    const [ownedLists, sharedLists] = await Promise.all([
      this.getAllOwned(ctx),
      this.getSharedWithUser(ctx),
    ]);
    return [...ownedLists, ...sharedLists];
  }

  /**
   * The number of bookmarks each list's page shows the viewer by default, so
   * archived bookmarks don't count if the viewer hides them in lists.
   */
  static async getAllSizes(ctx: AuthedContext): Promise<Map<string, number>> {
    const [ownedLists, sharedLists, settings] = await Promise.all([
      ctx.db
        .select({
          id: bookmarkLists.id,
          type: bookmarkLists.type,
          query: bookmarkLists.query,
        })
        .from(bookmarkLists)
        .where(eq(bookmarkLists.userId, ctx.user.id)),
      ctx.db
        .select({
          id: listCollaborators.listId,
        })
        .from(listCollaborators)
        .where(eq(listCollaborators.userId, ctx.user.id)),
      ctx.db.query.users.findFirst({
        where: eq(users.id, ctx.user.id),
        columns: { archiveDisplayBehaviour: true },
      }),
    ]);

    const lists: ListSizeDescriptor[] = [
      ...ownedLists.map((list) =>
        list.type === "smart"
          ? { id: list.id, type: "smart" as const, query: list.query }
          : { id: list.id, type: "manual" as const },
      ),
      // Only manual lists can have collaborators.
      ...sharedLists.map((list) => ({ id: list.id, type: "manual" as const })),
    ];

    return this.getSizes(ctx, lists, {
      hideArchived: settings?.archiveDisplayBehaviour === "hide",
    });
  }

  static async getSizes(
    ctx: AuthedContext,
    lists: readonly ListSizeDescriptor[],
    { hideArchived }: { hideArchived: boolean },
  ): Promise<Map<string, number>> {
    const manualListIds = lists
      .filter((list) => list.type === "manual")
      .map((list) => list.id);
    const smartLists = lists.filter(
      (list): list is Extract<ListSizeDescriptor, { type: "smart" }> =>
        list.type === "smart",
    );

    const [manualSizes, smartSizes] = await Promise.all([
      manualListIds.length > 0
        ? ctx.db
            .select({
              listId: bookmarksInLists.listId,
              size: count(),
            })
            .from(bookmarksInLists)
            .where(
              and(
                inArray(bookmarksInLists.listId, manualListIds),
                // Other users' bookmarks in shared lists always count, as
                // they're presented to the viewer as not archived.
                hideArchived
                  ? notInArray(
                      bookmarksInLists.bookmarkId,
                      ctx.db
                        .select({ id: bookmarks.id })
                        .from(bookmarks)
                        .where(
                          and(
                            eq(bookmarks.userId, ctx.user.id),
                            eq(bookmarks.archived, true),
                          ),
                        ),
                    )
                  : undefined,
              ),
            )
            .groupBy(bookmarksInLists.listId)
        : Promise.resolve([]),
      Promise.all(
        smartLists.map(
          async (list) =>
            [
              list.id,
              await SmartList.getSizeForQuery(ctx, list.id, list.query, {
                hideArchived,
              }),
            ] as const,
        ),
      ),
    ]);

    const sizes = new Map(lists.map((list) => [list.id, 0]));
    manualSizes.forEach(({ listId, size }) => sizes.set(listId, size));
    smartSizes.forEach(([listId, size]) => sizes.set(listId, size));
    return sizes;
  }

  static async getAllOwned(
    ctx: AuthedContext,
  ): Promise<(ManualList | SmartList)[]> {
    const lists = await ctx.db.query.bookmarkLists.findMany({
      columns: {
        rssToken: false,
      },
      where: and(eq(bookmarkLists.userId, ctx.user.id)),
      with: {
        collaborators: {
          columns: {
            id: true,
          },
          limit: 1,
        },
      },
    });
    return lists.map((l) =>
      this.fromData(
        ctx,
        {
          ...l,
          userRole: "owner",
          hasCollaborators: l.collaborators.length > 0,
        },
        null /* this is an owned list */,
      ),
    );
  }

  static async forBookmark(ctx: AuthedContext, bookmarkId: string) {
    const lists = await ctx.db.query.bookmarksInLists.findMany({
      where: eq(bookmarksInLists.bookmarkId, bookmarkId),
      with: {
        list: {
          columns: {
            rssToken: false,
          },
          with: {
            collaborators: {
              where: eq(listCollaborators.userId, ctx.user.id),
              columns: {
                id: true,
                role: true,
              },
            },
          },
        },
      },
    });

    // For owner lists, we need to check if they actually have collaborators
    // by querying the collaborators table separately (without user filter)
    const ownerListIds = lists
      .filter((l) => l.list.userId === ctx.user.id)
      .map((l) => l.list.id);

    const listsWithCollaborators = new Set<string>();
    if (ownerListIds.length > 0) {
      // Use a single query with inArray instead of N queries
      const collaborators = await ctx.db.query.listCollaborators.findMany({
        where: inArray(listCollaborators.listId, ownerListIds),
        columns: {
          listId: true,
        },
      });
      collaborators.forEach((c) => {
        listsWithCollaborators.add(c.listId);
      });
    }

    return lists.flatMap((l) => {
      let userRole: "owner" | "editor" | "viewer" | null;
      let collaboratorEntry: ListCollaboratorEntry | null = null;
      if (l.list.collaborators.length > 0) {
        invariant(l.list.collaborators.length == 1);
        userRole = l.list.collaborators[0].role;
        collaboratorEntry = {
          membershipId: l.list.collaborators[0].id,
        };
      } else if (l.list.userId === ctx.user.id) {
        userRole = "owner";
      } else {
        userRole = null;
      }
      return userRole
        ? [
            this.fromData(
              ctx,
              {
                ...l.list,
                userRole,
                hasCollaborators:
                  userRole !== "owner"
                    ? true
                    : listsWithCollaborators.has(l.list.id),
              },
              collaboratorEntry,
            ),
          ]
        : [];
    });
  }

  /**
   * Check if the user can view this list and its bookmarks.
   */
  canUserView(): boolean {
    return switchCase(this.list.userRole, {
      owner: true,
      editor: true,
      viewer: true,
      public: true,
    });
  }

  /**
   * Check if the user can edit this list (add/remove bookmarks).
   */
  canUserEdit(): boolean {
    return switchCase(this.list.userRole, {
      owner: true,
      editor: true,
      viewer: false,
      public: false,
    });
  }

  /**
   * Check if the user can manage this list (edit metadata, delete, manage collaborators).
   * Only the owner can manage the list.
   */
  canUserManage(): boolean {
    return switchCase(this.list.userRole, {
      owner: true,
      editor: false,
      viewer: false,
      public: false,
    });
  }

  /**
   * Ensure the user can view this list. Throws if they cannot.
   */
  ensureCanView(): void {
    if (!this.canUserView()) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "User is not allowed to view this list",
      });
    }
  }

  /**
   * Ensure the user can edit this list. Throws if they cannot.
   */
  ensureCanEdit(): void {
    if (!this.canUserEdit()) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "User is not allowed to edit this list",
      });
    }
  }

  /**
   * Ensure the user can manage this list. Throws if they cannot.
   */
  ensureCanManage(): void {
    if (!this.canUserManage()) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "User is not allowed to manage this list",
      });
    }
  }

  protected cleanupRulesAfterListDeletion(tx: KarakeepDBTransaction) {
    const rules = tx
      .select({
        id: ruleEngineRulesTable.id,
        event: ruleEngineRulesTable.event,
      })
      .from(ruleEngineRulesTable)
      .where(eq(ruleEngineRulesTable.userId, this.ctx.user.id))
      .all();
    const rulesToDelete: string[] = [];
    const rulesToUpdate: { id: string; event: string }[] = [];

    for (const rule of rules) {
      let parsedEvent: unknown;
      try {
        parsedEvent = JSON.parse(rule.event);
      } catch {
        // Log and skip corrupted rule, continue with others
        console.error(`Failed to parse event JSON for rule ${rule.id}`);
        continue;
      }

      const ruleEvent = zRuleEngineRuleEventSchema.safeParse(parsedEvent);
      if (!ruleEvent.success) {
        // Log and skip invalid rule, continue with others
        console.error(`Failed to validate event schema for rule ${rule.id}`);
        continue;
      }
      const ruleEventData = ruleEvent.data;
      if (
        ruleEventData.type === "addedToList" ||
        ruleEventData.type === "removedFromList"
      ) {
        const filtered = ruleEventData.listIds.filter(
          (id: string) => id !== this.list.id,
        );
        if (filtered.length === ruleEventData.listIds.length) {
          continue;
        }
        if (filtered.length === 0) {
          rulesToDelete.push(rule.id);
        } else {
          const updatedEvent = {
            ...ruleEventData,
            listIds: filtered,
          };

          rulesToUpdate.push({
            id: rule.id,
            event: JSON.stringify(updatedEvent),
          });
        }
      }
    }

    if (rulesToDelete.length > 0) {
      tx.delete(ruleEngineRulesTable)
        .where(inArray(ruleEngineRulesTable.id, rulesToDelete))
        .run();
    }

    if (rulesToUpdate.length > 0) {
      for (const { id, event } of rulesToUpdate) {
        tx.update(ruleEngineRulesTable)
          .set({ event })
          .where(eq(ruleEngineRulesTable.id, id))
          .run();
      }
    }
  }

  async delete() {
    this.ensureCanManage();
    await this.ctx.db.transaction((tx) => {
      const res = tx
        .delete(bookmarkLists)
        .where(
          and(
            eq(bookmarkLists.id, this.list.id),
            eq(bookmarkLists.userId, this.ctx.user.id),
          ),
        )
        .returning({ id: bookmarkLists.id })
        .all();
      if (res.length === 0) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      this.cleanupRulesAfterListDeletion(tx);
    });
  }

  async getChildren(): Promise<(ManualList | SmartList)[]> {
    const lists = await List.getAllOwned(this.ctx);
    const listById = new Map(lists.map((l) => [l.id, l]));

    const adjecencyList = new Map<string, string[]>();

    // Initialize all lists with empty arrays first
    lists.forEach((l) => {
      adjecencyList.set(l.id, []);
    });

    // Then populate the parent-child relationships
    lists.forEach((l) => {
      const parentId = l.asZBookmarkList().parentId;
      if (parentId) {
        const currentChildren = adjecencyList.get(parentId) ?? [];
        currentChildren.push(l.id);
        adjecencyList.set(parentId, currentChildren);
      }
    });

    const resultIds: string[] = [];
    const queue: string[] = [this.list.id];
    // Guard against cycles in the hierarchy
    const visited = new Set<string>([this.list.id]);

    while (queue.length > 0) {
      const id = queue.pop()!;
      const children = adjecencyList.get(id) ?? [];
      children.forEach((childId) => {
        if (visited.has(childId)) {
          return;
        }
        visited.add(childId);
        queue.push(childId);
        resultIds.push(childId);
      });
    }

    return resultIds.map((id) => listById.get(id)!);
  }

  async update(
    input: z.infer<typeof zEditBookmarkListSchemaWithValidation>,
  ): Promise<void> {
    this.ensureCanManage();
    // The ancestry check and the write share an immediate transaction so
    // that concurrent moves can't both pass the check and form a cycle.
    const result = await this.ctx.db.transaction(
      (tx) => {
        if (input.parentId) {
          List.ensureValidParent(
            tx,
            this.ctx.user.id,
            input.parentId,
            this.list.id,
          );
        }
        return tx
          .update(bookmarkLists)
          .set({
            name: input.name,
            description: input.description,
            icon: input.icon,
            parentId: input.parentId,
            query: input.query,
            public: input.public,
          })
          .where(
            and(
              eq(bookmarkLists.id, this.list.id),
              eq(bookmarkLists.userId, this.ctx.user.id),
            ),
          )
          .returning()
          .all();
      },
      { behavior: "immediate" },
    );
    if (result.length == 0) {
      throw new TRPCError({ code: "NOT_FOUND" });
    }
    invariant(result[0].userId === this.ctx.user.id);
    // Fetch current collaborators to update hasCollaborators
    const collaboratorsCount =
      await this.ctx.db.query.listCollaborators.findMany({
        where: eq(listCollaborators.listId, this.list.id),
        columns: {
          id: true,
        },
        limit: 1,
      });
    this.list = {
      ...result[0],
      userRole: "owner",
      hasCollaborators: collaboratorsCount.length > 0,
    };
  }

  private async setRssToken(token: string | null) {
    const result = await this.ctx.db
      .update(bookmarkLists)
      .set({ rssToken: token })
      .where(
        and(
          eq(bookmarkLists.id, this.list.id),
          eq(bookmarkLists.userId, this.ctx.user.id),
        ),
      )
      .returning();
    if (result.length == 0) {
      throw new TRPCError({ code: "NOT_FOUND" });
    }
    return result[0].rssToken;
  }

  async getRssToken(): Promise<string | null> {
    this.ensureCanManage();
    const [result] = await this.ctx.db
      .select({ rssToken: bookmarkLists.rssToken })
      .from(bookmarkLists)
      .where(
        and(
          eq(bookmarkLists.id, this.list.id),
          eq(bookmarkLists.userId, this.ctx.user.id),
        ),
      )
      .limit(1);
    return result.rssToken ?? null;
  }

  async regenRssToken() {
    this.ensureCanManage();
    return await this.setRssToken(crypto.randomBytes(32).toString("hex"));
  }

  async clearRssToken() {
    this.ensureCanManage();
    await this.setRssToken(null);
  }

  /**
   * Add a collaborator to this list by email.
   * Creates a pending invitation that must be accepted by the user.
   * Returns the invitation ID.
   */
  async addCollaboratorByEmail(
    email: string,
    role: "viewer" | "editor",
  ): Promise<string> {
    this.ensureCanManage();

    return await ListInvitation.inviteByEmail(this.ctx, {
      email,
      role,
      listId: this.list.id,
      listName: this.list.name,
      listType: this.list.type,
      listOwnerId: this.list.userId,
      inviterUserId: this.ctx.user.id,
      inviterName: this.ctx.user.name ?? null,
    });
  }

  /**
   * Remove a collaborator from this list.
   * Only the list owner can remove collaborators.
   * This also removes all bookmarks that the collaborator added to the list.
   */
  async removeCollaborator(userId: string): Promise<void> {
    this.ensureCanManage();

    const result = await this.ctx.db
      .delete(listCollaborators)
      .where(
        and(
          eq(listCollaborators.listId, this.list.id),
          eq(listCollaborators.userId, userId),
        ),
      )
      .returning({ id: listCollaborators.id });

    if (result.length === 0) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Collaborator not found",
      });
    }
  }

  /**
   * Allow a user to leave a list (remove themselves as a collaborator).
   * This bypasses the owner check since users should be able to leave lists they're collaborating on.
   * This also removes all bookmarks that the user added to the list.
   */
  async leaveList(): Promise<void> {
    if (this.list.userRole === "owner") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "List owners cannot leave their own list. Delete the list instead.",
      });
    }

    const result = await this.ctx.db
      .delete(listCollaborators)
      .where(
        and(
          eq(listCollaborators.listId, this.list.id),
          eq(listCollaborators.userId, this.ctx.user.id),
        ),
      )
      .returning({ id: listCollaborators.id });

    if (result.length === 0) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Collaborator not found",
      });
    }
  }

  /**
   * Update a collaborator's role.
   */
  async updateCollaboratorRole(
    userId: string,
    role: "viewer" | "editor",
  ): Promise<void> {
    this.ensureCanManage();

    const result = await this.ctx.db
      .update(listCollaborators)
      .set({ role })
      .where(
        and(
          eq(listCollaborators.listId, this.list.id),
          eq(listCollaborators.userId, userId),
        ),
      )
      .returning({ id: listCollaborators.id });

    if (result.length === 0) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Collaborator not found",
      });
    }
  }

  /**
   * Get all collaborators for this list, including pending invitations.
   * For privacy, pending invitations show masked user info unless the invitation has been accepted.
   */
  async getCollaborators() {
    this.ensureCanView();

    const isOwner = this.list.userId === this.ctx.user.id;

    const [collaborators, invitations] = await Promise.all([
      this.ctx.db.query.listCollaborators.findMany({
        where: eq(listCollaborators.listId, this.list.id),
        with: {
          user: {
            columns: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      }),
      // Only show invitations for the owner
      isOwner
        ? ListInvitation.invitationsForList(this.ctx, {
            listId: this.list.id,
          })
        : [],
    ]);

    // Get the owner information
    const owner = await this.ctx.db.query.users.findFirst({
      where: eq(users.id, this.list.userId),
      columns: {
        id: true,
        name: true,
        email: true,
        image: true,
      },
    });

    const collaboratorEntries = collaborators.map((c) => {
      return {
        id: c.id,
        userId: c.userId,
        role: c.role,
        status: "accepted" as const,
        addedAt: c.addedAt,
        invitedAt: c.addedAt,
        user: {
          id: c.user.id,
          name: c.user.name,
          // Only show email to the owner for privacy
          email: isOwner ? c.user.email : null,
          image: c.user.image,
        },
      };
    });

    return {
      collaborators: [...collaboratorEntries, ...invitations],
      owner: owner
        ? {
            id: owner.id,
            name: owner.name,
            // Only show owner email to the owner for privacy
            email: isOwner ? owner.email : null,
            image: owner.image,
          }
        : null,
    };
  }

  /**
   * Get all lists shared with the user (as a collaborator).
   * Only includes lists where the invitation has been accepted.
   */
  static async getSharedWithUser(
    ctx: AuthedContext,
  ): Promise<(ManualList | SmartList)[]> {
    const collaborations = await ctx.db.query.listCollaborators.findMany({
      where: eq(listCollaborators.userId, ctx.user.id),
      with: {
        list: {
          columns: {
            rssToken: false,
          },
        },
      },
    });

    return collaborations.map((c) =>
      this.fromData(
        ctx,
        {
          ...c.list,
          userRole: c.role,
          hasCollaborators: true, // If you're a collaborator, the list has collaborators
        },
        {
          membershipId: c.id,
        },
      ),
    );
  }

  abstract get type(): "manual" | "smart";
  abstract getBookmarkIds(): Promise<string[]>;
  // A condition on the `bookmarks` table matching the list's bookmarks. It
  // doesn't scope by user, so callers must also filter on `bookmarks.userId`.
  abstract getBookmarksCondition(
    visitedListIds?: Set<string>,
    options?: BookmarkConditionOptions,
  ): Promise<SQL>;
  abstract getSize(): Promise<number>;
  abstract addBookmark(bookmarkId: string): Promise<void>;
  abstract removeBookmark(bookmarkId: string): Promise<void>;
  abstract mergeInto(
    targetList: List,
    deleteSourceAfterMerge: boolean,
  ): Promise<void>;
}

export class SmartList extends List {
  private static readonly MAX_VISITED_LISTS = 30;
  private static readonly PREVIEW_SAMPLE_SIZE = 3;
  private static readonly PREVIEW_TEXT_PREFIX = 2000;

  /**
   * What a smart list with this query would hold. Goes through the same SQL
   * condition as a real smart list, so it doesn't need the search engine.
   */
  static async preview(
    ctx: AuthedContext,
    query: string,
  ): Promise<{
    count: number;
    sample: { id: string; title: string | null }[];
  }> {
    const parsedQuery = parseSearchQuery(query);
    if (parsedQuery.result !== "full" || parsedQuery.text.length > 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Smart search query is not valid",
      });
    }
    if (!parsedQuery.matcher) {
      return { count: 0, sample: [] };
    }

    const condition = and(
      eq(bookmarks.userId, ctx.user.id),
      await getBookmarksConditionFromMatcher(ctx, parsedQuery.matcher),
    );
    const [[{ matches }], sample] = await Promise.all([
      ctx.db.select({ matches: count() }).from(bookmarks).where(condition),
      ctx.db
        .select({
          id: bookmarks.id,
          title: bookmarks.title,
          linkTitle: bookmarkLinks.title,
          url: bookmarkLinks.url,
          // Only the first line is used, so don't read whole notes.
          text: sql<
            string | null
          >`substr(${bookmarkTexts.text}, 1, ${SmartList.PREVIEW_TEXT_PREFIX})`,
          fileName: bookmarkAssets.fileName,
        })
        .from(bookmarks)
        .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
        .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
        .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
        .where(condition)
        .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id))
        .limit(SmartList.PREVIEW_SAMPLE_SIZE),
    ]);

    return {
      count: matches,
      sample: sample.map((row) => ({
        id: row.id,
        title:
          row.title?.trim() ||
          row.linkTitle?.trim() ||
          row.url ||
          row.fileName ||
          (row.text ? getTextDisplayTitle(row.text) : null) ||
          null,
      })),
    };
  }

  parsedQuery: ReturnType<typeof parseSearchQuery> | null = null;

  constructor(ctx: AuthedContext, list: ZBookmarkList & { userId: string }) {
    super(ctx, list);
  }

  get type(): "smart" {
    invariant(this.list.type === "smart");
    return this.list.type;
  }

  get query() {
    invariant(this.list.query);
    return this.list.query;
  }

  getParsedQuery() {
    if (!this.parsedQuery) {
      const result = parseSearchQuery(this.query);
      if (result.result !== "full") {
        throw new Error("Invalid smart list query");
      }
      this.parsedQuery = result;
    }
    return this.parsedQuery;
  }

  async getBookmarksCondition(
    visitedListIds = new Set<string>(),
    options?: BookmarkConditionOptions,
  ): Promise<SQL> {
    if (visitedListIds.size >= SmartList.MAX_VISITED_LISTS) {
      return sqlFalse();
    }

    if (visitedListIds.has(this.list.id)) {
      return sqlFalse();
    }

    const newVisitedListIds = new Set(visitedListIds);
    newVisitedListIds.add(this.list.id);

    const parsedQuery = this.getParsedQuery();
    if (!parsedQuery.matcher) {
      return sqlFalse();
    }
    return await getBookmarksConditionFromMatcher(
      this.ctx,
      parsedQuery.matcher,
      newVisitedListIds,
      options,
    );
  }

  async getBookmarkIds(): Promise<string[]> {
    const results = await this.ctx.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.userId, this.ctx.user.id),
          await this.getBookmarksCondition(),
        ),
      );
    return results.map((r) => r.id);
  }

  static async getSizeForQuery(
    ctx: AuthedContext,
    listId: string,
    query: string | null,
    { hideArchived = false } = {},
  ): Promise<number> {
    invariant(query);
    const parsedQuery = parseSearchQuery(query);
    if (parsedQuery.result !== "full") {
      throw new Error("Invalid smart list query");
    }
    const { matcher } = parsedQuery;
    if (!matcher) {
      return 0;
    }

    // Fast path: count directly on tagsOnBookmarks without PK lookups into
    // bookmarks. Tags are only ever attached to their owner's bookmarks, and
    // DISTINCT avoids double-counting when case variants share a bookmark.
    // Leaving out archived bookmarks needs the bookmarks table.
    if (matcher.type === "tagName" && !matcher.inverse && !hideArchived) {
      const [result] = await ctx.db
        .select({
          count: countDistinct(tagsOnBookmarks.bookmarkId),
        })
        .from(tagsOnBookmarks)
        .innerJoin(bookmarkTags, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
        .where(
          and(
            eq(bookmarkTags.userId, ctx.user.id),
            sql`lower(${bookmarkTags.name}) = lower(${matcher.tagName})`,
          ),
        );
      return result.count;
    }

    const condition = await getBookmarksConditionFromMatcher(
      ctx,
      matcher,
      new Set([listId]),
    );
    const [result] = await ctx.db
      .select({ count: count() })
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.userId, ctx.user.id),
          condition,
          hideArchived ? eq(bookmarks.archived, false) : undefined,
        ),
      );
    return result.count;
  }

  async getSize(): Promise<number> {
    return await SmartList.getSizeForQuery(this.ctx, this.list.id, this.query);
  }

  addBookmark(_bookmarkId: string): Promise<void> {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Smart lists cannot be added to",
    });
  }

  removeBookmark(_bookmarkId: string): Promise<void> {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Smart lists cannot be removed from",
    });
  }

  mergeInto(
    _targetList: List,
    _deleteSourceAfterMerge: boolean,
  ): Promise<void> {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Smart lists cannot be merged",
    });
  }
}

export class ManualList extends List {
  constructor(
    ctx: AuthedContext,
    list: ZBookmarkList & { userId: string },
    private collaboratorEntry: ListCollaboratorEntry | null,
  ) {
    super(ctx, list);
  }

  get type(): "manual" {
    invariant(this.list.type === "manual");
    return this.list.type;
  }

  async getBookmarkIds(): Promise<string[]> {
    const results = await this.ctx.db
      .select({ id: bookmarksInLists.bookmarkId })
      .from(bookmarksInLists)
      .where(eq(bookmarksInLists.listId, this.list.id));
    return results.map((r) => r.id);
  }

  async getBookmarksCondition(
    _visitedListIds?: Set<string>,
    _options?: BookmarkConditionOptions,
  ): Promise<SQL> {
    return inArray(
      bookmarks.id,
      this.ctx.db
        .select({ id: bookmarksInLists.bookmarkId })
        .from(bookmarksInLists)
        .where(eq(bookmarksInLists.listId, this.list.id)),
    );
  }

  async getSize(): Promise<number> {
    const results = await this.ctx.db
      .select({ count: count() })
      .from(bookmarksInLists)
      .where(eq(bookmarksInLists.listId, this.list.id));
    return results[0].count;
  }

  async addBookmark(bookmarkId: string): Promise<void> {
    this.ensureCanEdit();

    try {
      await this.ctx.db.insert(bookmarksInLists).values({
        listId: this.list.id,
        bookmarkId,
        listMembershipId: this.collaboratorEntry?.membershipId,
      });
      const bookmark = await this.ctx.db.query.bookmarks.findFirst({
        where: eq(bookmarks.id, bookmarkId),
        columns: { userId: true },
      });
      if (bookmark) {
        await RuleEngine.triggerOnEvent(
          bookmark.userId,
          bookmarkId,
          [
            {
              type: "addedToList",
              listId: this.list.id,
            },
          ],
          undefined,
          this.ctx.db,
        );
      }
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        // this is fine, it just means the bookmark is already in the list
        return;
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong",
      });
    }
  }

  async removeBookmark(bookmarkId: string): Promise<void> {
    // Check that the user can edit this list
    this.ensureCanEdit();

    const deleted = await this.ctx.db
      .delete(bookmarksInLists)
      .where(
        and(
          eq(bookmarksInLists.listId, this.list.id),
          eq(bookmarksInLists.bookmarkId, bookmarkId),
        ),
      )
      .returning({ bookmarkId: bookmarksInLists.bookmarkId });
    if (deleted.length === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Bookmark ${bookmarkId} is already not in list ${this.list.id}`,
      });
    }
    const bookmark = await this.ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      columns: { userId: true },
    });
    if (bookmark) {
      await RuleEngine.triggerOnEvent(
        bookmark.userId,
        bookmarkId,
        [
          {
            type: "removedFromList",
            listId: this.list.id,
          },
        ],
        undefined,
        this.ctx.db,
      );
    }
  }

  async update(input: z.infer<typeof zEditBookmarkListSchemaWithValidation>) {
    if (input.query) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Manual lists cannot have a query",
      });
    }
    return super.update(input);
  }

  async mergeInto(
    targetList: List,
    deleteSourceAfterMerge: boolean,
  ): Promise<void> {
    this.ensureCanManage();
    targetList.ensureCanManage();
    if (targetList.type !== "manual") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "You can only merge into a manual list",
      });
    }

    // Only move the caller's own bookmarks, like addToList does. Bookmarks
    // added by collaborators stay tied to their membership of the source list.
    const ownedBookmarks = await this.ctx.db
      .select({ id: bookmarksInLists.bookmarkId })
      .from(bookmarksInLists)
      .innerJoin(bookmarks, eq(bookmarks.id, bookmarksInLists.bookmarkId))
      .where(
        and(
          eq(bookmarksInLists.listId, this.list.id),
          eq(bookmarks.userId, this.ctx.user.id),
        ),
      );

    await this.ctx.db.transaction((tx) => {
      if (ownedBookmarks.length > 0) {
        tx.insert(bookmarksInLists)
          .values(
            ownedBookmarks.map(({ id }) => ({
              bookmarkId: id,
              listId: targetList.id,
            })),
          )
          .onConflictDoNothing()
          .run();
      }

      if (deleteSourceAfterMerge) {
        tx.delete(bookmarkLists)
          .where(eq(bookmarkLists.id, this.list.id))
          .run();
        this.cleanupRulesAfterListDeletion(tx);
      }
    });
  }
}
