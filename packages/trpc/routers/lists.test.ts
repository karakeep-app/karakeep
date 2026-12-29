import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

import {
  BookmarkTypes,
  zNewBookmarkRequestSchema,
} from "@karakeep/shared/types/bookmarks";
import {
  bookmarkLinks,
  bookmarkLists,
  bookmarkTags,
  tagsOnBookmarks,
} from "@karakeep/db/schema";
import { isArchiveOnlyQuery } from "@karakeep/shared/searchQueryParser";
import type { ZApiKeyScope } from "@karakeep/shared/types/apiKeys";
import {
  MAX_LIST_ICON_LENGTH,
  zNewBookmarkListSchema,
} from "@karakeep/shared/types/lists";

import type { APICallerType, CustomTestContext } from "../testUtils";
import { defaultBeforeEach, getApiKeyCallerForPlainKey } from "../testUtils";

async function createTestBookmark(api: APICallerType) {
  const newBookmarkInput: z.infer<typeof zNewBookmarkRequestSchema> = {
    type: BookmarkTypes.TEXT,
    text: "Test bookmark text",
  };
  const createdBookmark = await api.bookmarks.createBookmark(newBookmarkInput);
  return createdBookmark.id;
}

async function shareList(
  ownerApi: APICallerType,
  collaboratorApi: APICallerType,
  listId: string,
  role: "viewer" | "editor",
) {
  const collaborator = await collaboratorApi.users.whoami();
  const { invitationId } = await ownerApi.lists.addCollaborator({
    listId,
    email: collaborator.email!,
    role,
  });
  await collaboratorApi.lists.acceptInvitation({ invitationId });
}

async function getRuleByName(api: APICallerType, name: string) {
  const { rules } = await api.rules.list();
  return rules.find((rule) => rule.name === name);
}

beforeEach<CustomTestContext>(defaultBeforeEach(true));

describe("Lists Routes", () => {
  test<CustomTestContext>("create list", async ({ apiCallers }) => {
    const api = apiCallers[0].lists;
    const newListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Test List",
      description: "A test list",
      icon: "📋",
      type: "manual",
    };

    const createdList = await api.create(newListInput);

    expect(createdList).toMatchObject({
      name: newListInput.name,
      description: newListInput.description,
      icon: newListInput.icon,
      type: newListInput.type,
    });

    const lists = await api.list();
    const listFromList = lists.lists.find((l) => l.id === createdList.id);
    expect(listFromList).toBeDefined();
    expect(listFromList?.name).toEqual(newListInput.name);
  });

  test<CustomTestContext>("rejects an oversized icon", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;
    const icon = "a".repeat(MAX_LIST_ICON_LENGTH + 1);

    await expect(api.create({ name: "Test List", icon })).rejects.toThrow(
      /too_big/,
    );
    const list = await api.create({ name: "Test List", icon: "📋" });
    await expect(api.edit({ listId: list.id, icon })).rejects.toThrow(
      /too_big/,
    );
  });

  test<CustomTestContext>("edit list", async ({ apiCallers }) => {
    const api = apiCallers[0].lists;

    // First, create a list
    const createdListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Original List",
      description: "Original description",
      icon: "📋",
      type: "manual",
    };
    const createdList = await api.create(createdListInput);

    // Update it
    const updatedListInput = {
      listId: createdList.id,
      name: "Updated List",
      description: "Updated description",
      icon: "⭐️",
    };
    const updatedList = await api.edit(updatedListInput);

    expect(updatedList.name).toEqual(updatedListInput.name);
    expect(updatedList.description).toEqual(updatedListInput.description);
    expect(updatedList.icon).toEqual(updatedListInput.icon);

    // Verify the update
    const lists = await api.list();
    const listFromList = lists.lists.find((l) => l.id === createdList.id);
    expect(listFromList).toBeDefined();
    expect(listFromList?.name).toEqual(updatedListInput.name);

    // Test editing a non-existent list
    await expect(() =>
      api.edit({ listId: "non-existent-id", name: "Fail" }),
    ).rejects.toThrow(/List not found/);
  });

  describe("previewSmartQuery", () => {
    test<CustomTestContext>("returns the count and the newest titles", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      const ids = [];
      for (const title of ["First", "Second", "Third", "Fourth"]) {
        const bookmark = await api.bookmarks.createBookmark({
          type: BookmarkTypes.TEXT,
          text: `${title} body`,
          title,
          favourited: true,
        });
        ids.push(bookmark.id);
      }
      await api.bookmarks.createBookmark({
        type: BookmarkTypes.TEXT,
        text: "Not a favourite",
      });

      const preview = await api.lists.previewSmartQuery({ query: "is:fav" });

      expect(preview.count).toBe(4);
      expect(preview.sample).toHaveLength(3);
      for (const item of preview.sample) {
        expect(ids).toContain(item.id);
        expect(item.title).toEqual(expect.any(String));
      }
    });

    test<CustomTestContext>("falls back to the text of untitled bookmarks", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      await api.bookmarks.createBookmark({
        type: BookmarkTypes.TEXT,
        text: "Line one\nLine two",
        favourited: true,
      });

      const preview = await api.lists.previewSmartQuery({ query: "is:fav" });

      expect(preview.sample.map((item) => item.title)).toEqual(["Line one"]);
    });

    test<CustomTestContext>("agrees with the size of a real smart list", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      await api.bookmarks.createBookmark({
        type: BookmarkTypes.TEXT,
        text: "Favourite",
        favourited: true,
      });
      const list = await api.lists.create({
        name: "Favourites",
        icon: "⭐",
        type: "smart",
        query: "is:fav",
      });

      const preview = await api.lists.previewSmartQuery({ query: "is:fav" });
      const { stats } = await api.lists.stats();

      expect(preview.count).toBe(stats.get(list.id));
    });

    test<CustomTestContext>("doesn't see other users' bookmarks", async ({
      apiCallers,
    }) => {
      await apiCallers[0].bookmarks.createBookmark({
        type: BookmarkTypes.TEXT,
        text: "Someone else's",
        favourited: true,
      });

      const preview = await apiCallers[1].lists.previewSmartQuery({
        query: "is:fav",
      });

      expect(preview).toEqual({ count: 0, sample: [] });
    });

    test<CustomTestContext>("rejects queries a smart list can't have", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0].lists;

      await expect(
        api.previewSmartQuery({ query: "plain text" }),
      ).rejects.toThrow(/not valid/);
      await expect(api.previewSmartQuery({ query: "is:" })).rejects.toThrow(
        /not valid/,
      );
    });
  });

  describe("stats with archived bookmarks", () => {
    // The number of bookmarks the list's page shows by default.
    async function numShown(
      api: APICallerType,
      listId: string,
      behaviour: "show" | "hide",
    ) {
      const { bookmarks } = await api.bookmarks.getBookmarks({
        listId,
        archived: behaviour === "hide" ? false : undefined,
      });
      return bookmarks.length;
    }

    test<CustomTestContext>("manual and smart lists follow the user's setting", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      const manual = await api.lists.create({
        name: "Manual",
        icon: "📋",
        type: "manual",
      });
      const allArchived = await api.lists.create({
        name: "All archived",
        icon: "📋",
        type: "manual",
      });
      const [favourites, tagged, archived, notArchived] = await Promise.all(
        ["is:fav", "#tech", "is:archived", "-is:archived"].map((query) =>
          api.lists.create({ name: query, icon: "⭐", type: "smart", query }),
        ),
      );
      for (const isArchived of [false, false, true]) {
        const { id } = await api.bookmarks.createBookmark({
          type: BookmarkTypes.TEXT,
          text: "Bookmark",
          favourited: true,
          archived: isArchived,
        });
        await api.bookmarks.updateTags({
          bookmarkId: id,
          attach: [{ tagName: "tech" }],
          detach: [],
        });
        await api.lists.addToList({ listId: manual.id, bookmarkId: id });
        if (isArchived) {
          await api.lists.addToList({ listId: allArchived.id, bookmarkId: id });
        }
      }

      const lists = [
        manual,
        allArchived,
        favourites,
        tagged,
        archived,
        notArchived,
      ];
      for (const { behaviour, expected } of [
        { behaviour: "show" as const, expected: [3, 1, 3, 3, 1, 2] },
        { behaviour: "hide" as const, expected: [2, 0, 2, 2, 1, 2] },
      ]) {
        await api.users.updateSettings({ archiveDisplayBehaviour: behaviour });
        const { stats } = await api.lists.stats();

        expect(lists.map((l) => stats.get(l.id))).toEqual(expected);
        expect(
          await Promise.all(
            lists.map((l) =>
              numShown(
                api,
                l.id,
                isArchiveOnlyQuery(l.query) ? "show" : behaviour,
              ),
            ),
          ),
        ).toEqual(expected);
      }
    });

    test<CustomTestContext>("shared lists only leave out the viewer's own archived bookmarks", async ({
      apiCallers,
    }) => {
      const [ownerApi, collaboratorApi] = apiCallers;
      const list = await ownerApi.lists.create({
        name: "Shared",
        icon: "📚",
        type: "manual",
      });
      await shareList(ownerApi, collaboratorApi, list.id, "editor");

      // The owner archived 2 of their 3 bookmarks, the collaborator 1 of 2.
      for (const { api, archived } of [
        { api: ownerApi, archived: [false, true, true] },
        { api: collaboratorApi, archived: [false, true] },
      ]) {
        for (const isArchived of archived) {
          const { id } = await api.bookmarks.createBookmark({
            type: BookmarkTypes.TEXT,
            text: "Bookmark",
            archived: isArchived,
          });
          await api.lists.addToList({ listId: list.id, bookmarkId: id });
        }
      }

      // Each viewer's own setting applies.
      await collaboratorApi.users.updateSettings({
        archiveDisplayBehaviour: "hide",
      });
      expect((await ownerApi.lists.stats()).stats.get(list.id)).toBe(5);
      expect((await collaboratorApi.lists.stats()).stats.get(list.id)).toBe(4);
      expect(await numShown(collaboratorApi, list.id, "hide")).toBe(4);

      await ownerApi.users.updateSettings({ archiveDisplayBehaviour: "hide" });
      expect((await ownerApi.lists.stats()).stats.get(list.id)).toBe(3);
      expect(await numShown(ownerApi, list.id, "hide")).toBe(3);
    });

    test<CustomTestContext>("public lists count archived bookmarks, as their page shows them", async ({
      apiCallers,
      unauthedAPICaller,
    }) => {
      const api = apiCallers[0];
      await api.users.updateSettings({ archiveDisplayBehaviour: "hide" });
      const list = await api.lists.create({
        name: "Public",
        icon: "📚",
        type: "manual",
      });
      const { id } = await api.bookmarks.createBookmark({
        type: BookmarkTypes.TEXT,
        text: "Bookmark",
        archived: true,
      });
      await api.lists.addToList({ listId: list.id, bookmarkId: id });
      await api.lists.edit({ listId: list.id, public: true });

      const page =
        await unauthedAPICaller.publicBookmarks.getPublicBookmarksInList({
          listId: list.id,
        });

      expect(page.list.numItems).toBe(1);
      expect(page.bookmarks).toHaveLength(1);
    });
  });

  test<CustomTestContext>("merge lists", async ({ apiCallers }) => {
    const api = apiCallers[0].lists;

    // First, create a real bookmark
    const bookmarkId = await createTestBookmark(apiCallers[0]);

    // Create two lists
    const sourceListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Source List",
      type: "manual",
      icon: "📚",
    };
    const targetListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Target List",
      type: "manual",
      icon: "📖",
    };
    const sourceList = await api.create(sourceListInput);
    const targetList = await api.create(targetListInput);

    // Add the real bookmark to source list
    await api.addToList({ listId: sourceList.id, bookmarkId });

    // Merge
    await api.merge({
      sourceId: sourceList.id,
      targetId: targetList.id,
      deleteSourceAfterMerge: true,
    });

    // Verify source list is deleted and bookmark is in target
    const lists = await api.list();
    expect(lists.lists.find((l) => l.id === sourceList.id)).toBeUndefined();
    const targetListsOfBookmark = await api.getListsOfBookmark({
      bookmarkId,
    });
    expect(
      targetListsOfBookmark.lists.find((l) => l.id === targetList.id),
    ).toBeDefined();

    // Test merging invalid lists
    await expect(() =>
      api.merge({
        sourceId: sourceList.id,
        targetId: "non-existent-id",
        deleteSourceAfterMerge: true,
      }),
    ).rejects.toThrow(/List not found/);
  });

  test<CustomTestContext>("merge doesn't move collaborators' bookmarks", async ({
    apiCallers,
  }) => {
    const [ownerApi, editorApi, viewerApi] = apiCallers;

    const sourceList = await ownerApi.lists.create({
      name: "Source List",
      type: "manual",
      icon: "📚",
    });
    const targetList = await ownerApi.lists.create({
      name: "Target List",
      type: "manual",
      icon: "📖",
    });
    await shareList(ownerApi, editorApi, sourceList.id, "editor");
    await shareList(ownerApi, viewerApi, targetList.id, "viewer");

    const ownerBookmarkId = await createTestBookmark(ownerApi);
    const editorBookmarkId = await createTestBookmark(editorApi);
    await ownerApi.lists.addToList({
      listId: sourceList.id,
      bookmarkId: ownerBookmarkId,
    });
    await editorApi.lists.addToList({
      listId: sourceList.id,
      bookmarkId: editorBookmarkId,
    });

    await ownerApi.lists.merge({
      sourceId: sourceList.id,
      targetId: targetList.id,
      deleteSourceAfterMerge: true,
    });

    const { bookmarks } = await viewerApi.bookmarks.getBookmarks({
      listId: targetList.id,
    });
    expect(bookmarks.map((b) => b.id)).toEqual([ownerBookmarkId]);
    await expect(() =>
      viewerApi.bookmarks.getBookmark({ bookmarkId: editorBookmarkId }),
    ).rejects.toThrow(/Bookmark not found/);
  });

  test<CustomTestContext>("merge a list with only collaborators' bookmarks", async ({
    apiCallers,
  }) => {
    const [ownerApi, editorApi] = apiCallers;

    const sourceList = await ownerApi.lists.create({
      name: "Source List",
      type: "manual",
      icon: "📚",
    });
    const targetList = await ownerApi.lists.create({
      name: "Target List",
      type: "manual",
      icon: "📖",
    });
    await shareList(ownerApi, editorApi, sourceList.id, "editor");
    await editorApi.lists.addToList({
      listId: sourceList.id,
      bookmarkId: await createTestBookmark(editorApi),
    });

    await ownerApi.lists.merge({
      sourceId: sourceList.id,
      targetId: targetList.id,
      deleteSourceAfterMerge: false,
    });

    const { bookmarks } = await ownerApi.bookmarks.getBookmarks({
      listId: targetList.id,
    });
    expect(bookmarks).toHaveLength(0);
  });

  test<CustomTestContext>("delete list", async ({ apiCallers }) => {
    const api = apiCallers[0].lists;

    // Create a list
    const createdListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "List to Delete",
      type: "manual",
      icon: "📚",
    };
    const createdList = await api.create(createdListInput);

    // Delete it
    await api.delete({ listId: createdList.id });

    // Verify it's deleted
    const lists = await api.list();
    expect(lists.lists.find((l) => l.id === createdList.id)).toBeUndefined();

    // Test deleting a non-existent list
    await expect(() =>
      api.delete({ listId: "non-existent-id" }),
    ).rejects.toThrow(/List not found/);
  });

  describe("rule cleanup after list deletion", () => {
    test<CustomTestContext>("deletes rules that has only the deleted list in their event", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      const list = await api.lists.create({
        name: "Deleted List",
        type: "manual",
        icon: "📚",
      });

      await api.rules.create({
        name: "Only Deleted List Rule",
        description: "",
        enabled: true,
        event: { type: "addedToList", listIds: [list.id] },
        condition: { type: "alwaysTrue" },
        actions: [{ type: "favouriteBookmark" }],
      });

      await api.lists.delete({ listId: list.id });

      expect(
        await getRuleByName(api, "Only Deleted List Rule"),
      ).toBeUndefined();
    });

    test<CustomTestContext>("removes deleted list from multi-list rules", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      const deletedList = await api.lists.create({
        name: "Deleted List",
        type: "manual",
        icon: "📚",
      });
      const otherList = await api.lists.create({
        name: "Surviving List",
        type: "manual",
        icon: "📖",
      });

      await api.rules.create({
        name: "Multi List Rule",
        description: "",
        enabled: true,
        event: {
          type: "addedToList",
          listIds: [deletedList.id, otherList.id],
        },
        condition: { type: "alwaysTrue" },
        actions: [{ type: "favouriteBookmark" }],
      });

      await api.lists.delete({ listId: deletedList.id });

      expect(await getRuleByName(api, "Multi List Rule")).toMatchObject({
        event: { type: "addedToList", listIds: [otherList.id] },
      });
    });

    test<CustomTestContext>("leaves unrelated rules unchanged", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      const deletedList = await api.lists.create({
        name: "Deleted List",
        type: "manual",
        icon: "📚",
      });
      const unrelatedList = await api.lists.create({
        name: "Unrelated List",
        type: "manual",
        icon: "📖",
      });

      await api.rules.create({
        name: "Unrelated List Rule",
        description: "",
        enabled: true,
        event: { type: "addedToList", listIds: [unrelatedList.id] },
        condition: { type: "alwaysTrue" },
        actions: [{ type: "favouriteBookmark" }],
      });
      await api.rules.create({
        name: "Bookmark Rule",
        description: "",
        enabled: true,
        event: { type: "bookmarkAdded" },
        condition: { type: "alwaysTrue" },
        actions: [{ type: "favouriteBookmark" }],
      });

      await api.lists.delete({ listId: deletedList.id });

      expect(await getRuleByName(api, "Unrelated List Rule")).toMatchObject({
        event: { type: "addedToList", listIds: [unrelatedList.id] },
      });
      expect(await getRuleByName(api, "Bookmark Rule")).toMatchObject({
        event: { type: "bookmarkAdded" },
      });
    });

    test<CustomTestContext>("cleans up removed-from-list rules", async ({
      apiCallers,
    }) => {
      const api = apiCallers[0];
      const deletedList = await api.lists.create({
        name: "Deleted List",
        type: "manual",
        icon: "📚",
      });
      const survivingList = await api.lists.create({
        name: "Surviving List",
        type: "manual",
        icon: "📖",
      });

      await api.rules.create({
        name: "Removed From List Rule",
        description: "",
        enabled: true,
        event: {
          type: "removedFromList",
          listIds: [deletedList.id, survivingList.id],
        },
        condition: { type: "alwaysTrue" },
        actions: [{ type: "favouriteBookmark" }],
      });

      await api.lists.delete({ listId: deletedList.id });

      expect(await getRuleByName(api, "Removed From List Rule")).toMatchObject({
        event: { type: "removedFromList", listIds: [survivingList.id] },
      });
    });
  });

  test<CustomTestContext>("add and remove from list", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // First, create a real bookmark
    const bookmarkId = await createTestBookmark(apiCallers[0]);

    // Create a manual list
    const listInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Manual List",
      type: "manual",
      icon: "📚",
    };
    const createdList = await api.create(listInput);

    // Add to list
    await api.addToList({ listId: createdList.id, bookmarkId });

    // Verify addition
    const listsOfBookmark = await api.getListsOfBookmark({
      bookmarkId,
    });
    expect(
      listsOfBookmark.lists.find((l) => l.id === createdList.id),
    ).toBeDefined();

    // Remove from list
    await api.removeFromList({ listId: createdList.id, bookmarkId });

    // Verify removal
    const updatedListsOfBookmark = await api.getListsOfBookmark({
      bookmarkId,
    });
    expect(
      updatedListsOfBookmark.lists.find((l) => l.id === createdList.id),
    ).toBeUndefined();

    // Test on smart list (should fail)
    const smartListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Smart List",
      type: "smart",
      query: "#example",
      icon: "📚",
    };
    const smartList = await api.create(smartListInput);
    await expect(() =>
      api.addToList({ listId: smartList.id, bookmarkId }),
    ).rejects.toThrow(/Smart lists cannot be added to/);
  });

  test<CustomTestContext>("get and list lists", async ({ apiCallers }) => {
    const api = apiCallers[0].lists;

    const newListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Get Test List",
      type: "manual",
      icon: "📚",
    };
    const createdList = await api.create(newListInput);

    const getList = await api.get({ listId: createdList.id });
    expect(getList.name).toEqual(newListInput.name);

    const lists = await api.list();
    expect(lists.lists.length).toBeGreaterThan(0);
    expect(lists.lists.find((l) => l.id === createdList.id)).toBeDefined();
  });

  test<CustomTestContext>("get lists of bookmark and stats", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // First, create a real bookmark
    const bookmarkId = await createTestBookmark(apiCallers[0]);

    // Create a list and add the bookmark
    const listInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Stats Test List",
      type: "manual",
      icon: "📚",
    };
    const createdList = await api.create(listInput);
    await api.addToList({ listId: createdList.id, bookmarkId });

    const listsOfBookmark = await api.getListsOfBookmark({
      bookmarkId,
    });
    expect(listsOfBookmark.lists.length).toBeGreaterThan(0);

    const stats = await api.stats();
    expect(stats.stats.get(createdList.id)).toBeGreaterThan(0);
  });
});

describe("recursive delete", () => {
  test<CustomTestContext>("non-recursive delete (deleteChildren=false)", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // Create parent list
    const parentInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Parent List",
      type: "manual",
      icon: "📂",
    };
    const parentList = await api.create(parentInput);

    // Create child list
    const childInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Child List",
      parentId: parentList.id,
      type: "manual",
      icon: "📄",
    };
    const childList = await api.create(childInput);

    // Test both default behavior and explicit false
    // Default (should be false)
    await api.delete({ listId: parentList.id });

    let lists = await api.list();
    expect(lists.lists.find((l) => l.id === parentList.id)).toBeUndefined();
    let remainingChild = lists.lists.find((l) => l.id === childList.id);
    expect(remainingChild).toBeDefined();
    expect(remainingChild?.parentId).toBeNull();

    // Create another parent-child pair to test explicit false
    const parent2 = await api.create({
      name: "Parent List 2",
      type: "manual",
      icon: "📂",
    });
    const child2 = await api.create({
      name: "Child List 2",
      parentId: parent2.id,
      type: "manual",
      icon: "📄",
    });

    // Explicit deleteChildren=false
    await api.delete({ listId: parent2.id, deleteChildren: false });

    lists = await api.list();
    expect(lists.lists.find((l) => l.id === parent2.id)).toBeUndefined();
    remainingChild = lists.lists.find((l) => l.id === child2.id);
    expect(remainingChild).toBeDefined();
    expect(remainingChild?.parentId).toBeNull();
  });

  test<CustomTestContext>("recursive delete with multiple children", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // Create parent list
    const parentInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Parent List",
      type: "manual",
      icon: "📂",
    };
    const parentList = await api.create(parentInput);

    // Create multiple child lists
    const child1Input: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Child List 1",
      parentId: parentList.id,
      type: "manual",
      icon: "📄",
    };
    const child1 = await api.create(child1Input);

    const child2Input: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Child List 2",
      parentId: parentList.id,
      type: "manual",
      icon: "📄",
    };
    const child2 = await api.create(child2Input);

    const child3Input: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Child List 3",
      parentId: parentList.id,
      type: "smart",
      query: "is:fav",
      icon: "⭐",
    };
    const child3 = await api.create(child3Input);

    // Delete parent with deleteChildren=true
    await api.delete({ listId: parentList.id, deleteChildren: true });

    // Verify all lists are deleted
    const lists = await api.list();
    expect(lists.lists.find((l) => l.id === parentList.id)).toBeUndefined();
    expect(lists.lists.find((l) => l.id === child1.id)).toBeUndefined();
    expect(lists.lists.find((l) => l.id === child2.id)).toBeUndefined();
    expect(lists.lists.find((l) => l.id === child3.id)).toBeUndefined();
  });

  test<CustomTestContext>("recursive delete preserves bookmarks in deleted lists", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // Create a bookmark first
    const bookmarkId = await createTestBookmark(apiCallers[0]);

    // Create parent list
    const parentInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Parent List",
      type: "manual",
      icon: "📂",
    };
    const parentList = await api.create(parentInput);

    // Create child list with bookmark
    const childInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: "Child List",
      parentId: parentList.id,
      type: "manual",
      icon: "📄",
    };
    const childList = await api.create(childInput);

    // Add bookmark to child list
    await api.addToList({ listId: childList.id, bookmarkId });

    // Verify bookmark is in the list
    const listsBeforeDelete = await api.getListsOfBookmark({ bookmarkId });
    expect(
      listsBeforeDelete.lists.find((l) => l.id === childList.id),
    ).toBeDefined();

    // Delete parent with deleteChildren=true
    await api.delete({ listId: parentList.id, deleteChildren: true });

    // Verify lists are deleted
    const allLists = await api.list();
    expect(allLists.lists.find((l) => l.id === parentList.id)).toBeUndefined();
    expect(allLists.lists.find((l) => l.id === childList.id)).toBeUndefined();

    // Verify bookmark still exists but is not in any list
    const listsAfterDelete = await api.getListsOfBookmark({ bookmarkId });
    expect(listsAfterDelete.lists).toHaveLength(0);

    // Verify the bookmark itself still exists by trying to access it
    const bookmark = await apiCallers[0].bookmarks.getBookmark({
      bookmarkId,
    });
    expect(bookmark).toBeDefined();
    expect(bookmark.id).toBe(bookmarkId);
  });

  test<CustomTestContext>("recursive delete with complex hierarchy", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // Create a complex tree structure:
    //     root
    //    /  |  \
    //   A   B   C
    //  /|   |   |\
    // D E   F   G H
    //       |
    //       I

    const root = await api.create({
      name: "Root",
      type: "manual",
      icon: "🌳",
    });

    const listA = await api.create({
      name: "List A",
      parentId: root.id,
      type: "manual",
      icon: "📂",
    });

    const listB = await api.create({
      name: "List B",
      parentId: root.id,
      type: "smart",
      query: "is:fav",
      icon: "📂",
    });

    const listC = await api.create({
      name: "List C",
      parentId: root.id,
      type: "manual",
      icon: "📂",
    });

    const listD = await api.create({
      name: "List D",
      parentId: listA.id,
      type: "manual",
      icon: "📄",
    });

    const listE = await api.create({
      name: "List E",
      parentId: listA.id,
      type: "smart",
      query: "is:archived",
      icon: "📄",
    });

    const listF = await api.create({
      name: "List F",
      parentId: listB.id,
      type: "manual",
      icon: "📄",
    });

    const listG = await api.create({
      name: "List G",
      parentId: listC.id,
      type: "manual",
      icon: "📄",
    });

    const listH = await api.create({
      name: "List H",
      parentId: listC.id,
      type: "smart",
      query: "is:fav",
      icon: "📄",
    });

    const listI = await api.create({
      name: "List I",
      parentId: listF.id,
      type: "manual",
      icon: "📄",
    });

    const allCreatedIds = [
      root.id,
      listA.id,
      listB.id,
      listC.id,
      listD.id,
      listE.id,
      listF.id,
      listG.id,
      listH.id,
      listI.id,
    ];

    // Delete root with deleteChildren=true
    await api.delete({ listId: root.id, deleteChildren: true });

    // Verify entire tree is deleted
    const remainingLists = await api.list();
    allCreatedIds.forEach((id) => {
      expect(remainingLists.lists.find((l) => l.id === id)).toBeUndefined();
    });
  });

  test<CustomTestContext>("recursive delete edge cases", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // Test 1: Delete list with no children (should work fine)
    const standaloneList = await api.create({
      name: "Standalone List",
      type: "manual",
      icon: "📄",
    });

    await api.delete({ listId: standaloneList.id, deleteChildren: true });
    let lists = await api.list();
    expect(lists.lists.find((l) => l.id === standaloneList.id)).toBeUndefined();

    // Test 2: Delete child directly (no recursion needed)
    const parent = await api.create({
      name: "Parent",
      type: "manual",
      icon: "📂",
    });

    const child = await api.create({
      name: "Child",
      parentId: parent.id,
      type: "manual",
      icon: "📄",
    });

    await api.delete({ listId: child.id, deleteChildren: true });
    lists = await api.list();
    expect(lists.lists.find((l) => l.id === parent.id)).toBeDefined();
    expect(lists.lists.find((l) => l.id === child.id)).toBeUndefined();
  });

  test<CustomTestContext>("partial recursive delete on middle node", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    // Create hierarchy: grandparent -> parent -> child
    const grandparent = await api.create({
      name: "Grandparent",
      type: "manual",
      icon: "📂",
    });

    const parent = await api.create({
      name: "Parent",
      parentId: grandparent.id,
      type: "manual",
      icon: "📂",
    });

    const child = await api.create({
      name: "Child",
      parentId: parent.id,
      type: "manual",
      icon: "📄",
    });

    // Delete middle node (parent) with deleteChildren=true
    await api.delete({ listId: parent.id, deleteChildren: true });

    // Verify parent and child are deleted, but grandparent remains
    const lists = await api.list();
    expect(lists.lists.find((l) => l.id === grandparent.id)).toBeDefined();
    expect(lists.lists.find((l) => l.id === parent.id)).toBeUndefined();
    expect(lists.lists.find((l) => l.id === child.id)).toBeUndefined();
  });
});

describe("list hierarchy validation", () => {
  test<CustomTestContext>("rejects edits that would create a cycle", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    const listA = await api.create({ name: "A", type: "manual", icon: "📂" });
    const listB = await api.create({
      name: "B",
      parentId: listA.id,
      type: "manual",
      icon: "📂",
    });
    const listC = await api.create({
      name: "C",
      parentId: listB.id,
      type: "manual",
      icon: "📂",
    });

    await expect(
      api.edit({ listId: listA.id, parentId: listB.id }),
    ).rejects.toThrow(/descendants/);
    await expect(
      api.edit({ listId: listA.id, parentId: listC.id }),
    ).rejects.toThrow(/descendants/);

    // Moving a list elsewhere in the tree is still allowed
    await api.edit({ listId: listC.id, parentId: listA.id });
    const updated = await api.get({ listId: listC.id });
    expect(updated.parentId).toEqual(listA.id);
  });

  test<CustomTestContext>("rejects concurrent moves that would form a cycle", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;

    const listA = await api.create({ name: "A", type: "manual", icon: "📂" });
    const listB = await api.create({ name: "B", type: "manual", icon: "📂" });

    const results = await Promise.allSettled([
      api.edit({ listId: listA.id, parentId: listB.id }),
      api.edit({ listId: listB.id, parentId: listA.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  test<CustomTestContext>("rejects parents owned by other users", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0].lists;
    const otherList = await apiCallers[1].lists.create({
      name: "Other user's list",
      type: "manual",
      icon: "📂",
    });

    await expect(
      api.create({
        name: "Child",
        parentId: otherList.id,
        type: "manual",
        icon: "📂",
      }),
    ).rejects.toThrow(/Parent list not found/);

    const ownList = await api.create({
      name: "Own",
      type: "manual",
      icon: "📂",
    });
    await expect(
      api.edit({ listId: ownList.id, parentId: otherList.id }),
    ).rejects.toThrow(/Parent list not found/);

    // Sharing the list doesn't make it a valid parent either
    await shareList(apiCallers[1], apiCallers[0], otherList.id, "editor");
    await expect(
      api.edit({ listId: ownList.id, parentId: otherList.id }),
    ).rejects.toThrow(/Parent list not found/);
  });

  test<CustomTestContext>("keeps lists with legacy parent links editable", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].lists;
    const otherList = await apiCallers[1].lists.create({
      name: "Other user's list",
      type: "manual",
      icon: "📂",
    });
    const child = await api.create({
      name: "Child",
      type: "manual",
      icon: "📂",
    });
    // Simulate a parent link that predates the validation
    await db
      .update(bookmarkLists)
      .set({ parentId: otherList.id })
      .where(eq(bookmarkLists.id, child.id));

    // Edit forms resubmit the unchanged parent
    const updated = await api.edit({
      listId: child.id,
      name: "Renamed",
      parentId: otherList.id,
    });
    expect(updated.name).toEqual("Renamed");
  });

  test<CustomTestContext>("recursive delete terminates on pre-existing cycles", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].lists;

    const listA = await api.create({ name: "A", type: "manual", icon: "📂" });
    const listB = await api.create({
      name: "B",
      parentId: listA.id,
      type: "manual",
      icon: "📂",
    });
    // Simulate a cycle that predates the validation
    await db
      .update(bookmarkLists)
      .set({ parentId: listB.id })
      .where(eq(bookmarkLists.id, listA.id));

    await api.delete({ listId: listA.id, deleteChildren: true });

    const lists = await api.list();
    expect(lists.lists.find((l) => l.id === listA.id)).toBeUndefined();
    expect(lists.lists.find((l) => l.id === listB.id)).toBeUndefined();
  });
});

describe("Smart list qualifiers", () => {
  test<CustomTestContext>("smart list applies note and highlight qualifiers per user", async ({
    apiCallers,
  }) => {
    const ownerApi = apiCallers[0];
    const otherApi = apiCallers[1];

    const withNote = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Bookmark with a note",
      note: "Owner note",
    });
    await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Bookmark with an empty note",
      note: "",
    });
    const withHighlight = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/owner-highlight",
    });
    await ownerApi.highlights.create({
      bookmarkId: withHighlight.id,
      startOffset: 0,
      endOffset: 4,
      color: "yellow",
      text: "Test highlight",
      note: "",
    });

    await otherApi.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Other user's bookmark with a note",
      note: "Other user note",
    });
    const otherWithHighlight = await otherApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/other-highlight",
    });
    await otherApi.highlights.create({
      bookmarkId: otherWithHighlight.id,
      startOffset: 0,
      endOffset: 4,
      color: "yellow",
      text: "Other user's highlight",
      note: "",
    });

    const smartList = await ownerApi.lists.create({
      name: "Notes or highlights",
      type: "smart",
      query: "has:notes or has:highlights",
      icon: "📝",
    });

    const result = await ownerApi.bookmarks.getBookmarks({
      listId: smartList.id,
    });

    expect(result.bookmarks.map((bookmark) => bookmark.id).sort()).toEqual(
      [withNote.id, withHighlight.id].sort(),
    );
  });
});

describe("Nested smart lists", () => {
  test<CustomTestContext>("smart list can reference another smart list", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create a bookmark that is favourited
    const bookmark1 = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Favourited bookmark",
    });
    await api.bookmarks.updateBookmark({
      bookmarkId: bookmark1.id,
      favourited: true,
    });

    // Create a bookmark that is not favourited
    const bookmark2 = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Non-favourited bookmark",
    });

    // Create a smart list that matches favourited bookmarks
    await api.lists.create({
      name: "Favourites",
      type: "smart",
      query: "is:fav",
      icon: "⭐",
    });

    // Create a smart list that references the first smart list
    const smartListB = await api.lists.create({
      name: "From Favourites",
      type: "smart",
      query: "list:Favourites",
      icon: "📋",
    });

    // Get bookmarks from the nested smart list
    const bookmarksInSmartListB = await api.bookmarks.getBookmarks({
      listId: smartListB.id,
    });

    // Should contain the favourited bookmark
    expect(bookmarksInSmartListB.bookmarks.length).toBe(1);
    expect(bookmarksInSmartListB.bookmarks[0].id).toBe(bookmark1.id);

    // Verify bookmark2 is not in the nested smart list
    expect(
      bookmarksInSmartListB.bookmarks.find((b) => b.id === bookmark2.id),
    ).toBeUndefined();
  });

  test<CustomTestContext>("nested smart lists with multiple levels", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create a bookmark that is archived
    const bookmark = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Archived bookmark",
    });
    await api.bookmarks.updateBookmark({
      bookmarkId: bookmark.id,
      archived: true,
    });

    // Create smart list A: matches archived bookmarks
    await api.lists.create({
      name: "Archived",
      type: "smart",
      query: "is:archived",
      icon: "📦",
    });

    // Create smart list B: references list A
    await api.lists.create({
      name: "Level1",
      type: "smart",
      query: "list:Archived",
      icon: "1️⃣",
    });

    // Create smart list C: references list B (3 levels deep)
    const smartListC = await api.lists.create({
      name: "Level2",
      type: "smart",
      query: "list:Level1",
      icon: "2️⃣",
    });

    // Get bookmarks from the deepest nested smart list
    const bookmarksInSmartListC = await api.bookmarks.getBookmarks({
      listId: smartListC.id,
    });

    // Should contain the archived bookmark
    expect(bookmarksInSmartListC.bookmarks.length).toBe(1);
    expect(bookmarksInSmartListC.bookmarks[0].id).toBe(bookmark.id);
  });

  test<CustomTestContext>("smart list with inverse reference to another smart list", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create two bookmarks
    const favouritedBookmark = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Favourited bookmark",
    });
    await api.bookmarks.updateBookmark({
      bookmarkId: favouritedBookmark.id,
      favourited: true,
    });

    const normalBookmark = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Normal bookmark",
    });

    // Create a smart list that matches favourited bookmarks
    await api.lists.create({
      name: "Favourites",
      type: "smart",
      query: "is:fav",
      icon: "⭐",
    });

    // Create a smart list with negative reference to Favourites
    const notInFavourites = await api.lists.create({
      name: "Not In Favourites",
      type: "smart",
      query: "-list:Favourites",
      icon: "❌",
    });

    // Get bookmarks from the smart list
    const bookmarksNotInFav = await api.bookmarks.getBookmarks({
      listId: notInFavourites.id,
    });

    // Should contain only the non-favourited bookmark
    expect(bookmarksNotInFav.bookmarks.length).toBe(1);
    expect(bookmarksNotInFav.bookmarks[0].id).toBe(normalBookmark.id);
  });

  test<CustomTestContext>("circular reference between smart lists returns empty", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create a bookmark
    const bookmark = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Test bookmark",
    });
    await api.bookmarks.updateBookmark({
      bookmarkId: bookmark.id,
      favourited: true,
    });

    // Create smart list A that references smart list B
    const smartListA = await api.lists.create({
      name: "ListA",
      type: "smart",
      query: "list:ListB",
      icon: "🅰️",
    });

    // Create smart list B that references smart list A (circular!)
    await api.lists.create({
      name: "ListB",
      type: "smart",
      query: "list:ListA",
      icon: "🅱️",
    });

    // Querying ListA should return empty because of the circular reference
    const bookmarksInListA = await api.bookmarks.getBookmarks({
      listId: smartListA.id,
    });

    // Should be empty due to circular reference detection
    expect(bookmarksInListA.bookmarks.length).toBe(0);
  });

  test<CustomTestContext>("self-referencing smart list returns empty", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create a bookmark
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Test bookmark",
    });

    // Create a smart list that references itself
    const selfRefList = await api.lists.create({
      name: "SelfRef",
      type: "smart",
      query: "list:SelfRef",
      icon: "🔄",
    });

    // Querying should return empty because of self-reference
    const bookmarks = await api.bookmarks.getBookmarks({
      listId: selfRefList.id,
    });

    expect(bookmarks.bookmarks.length).toBe(0);
  });

  test<CustomTestContext>("three-way circular reference returns empty", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create a bookmark
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Test bookmark",
    });

    // Create three smart lists with circular references: A -> B -> C -> A
    const listA = await api.lists.create({
      name: "CircularA",
      type: "smart",
      query: "list:CircularB",
      icon: "🅰️",
    });

    await api.lists.create({
      name: "CircularB",
      type: "smart",
      query: "list:CircularC",
      icon: "🅱️",
    });

    await api.lists.create({
      name: "CircularC",
      type: "smart",
      query: "list:CircularA",
      icon: "©️",
    });

    // Querying any of them should return empty due to circular reference
    const bookmarksInListA = await api.bookmarks.getBookmarks({
      listId: listA.id,
    });

    expect(bookmarksInListA.bookmarks.length).toBe(0);
  });

  test<CustomTestContext>("smart list traversal above max visited lists returns empty", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    const bookmark = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Depth test bookmark",
    });

    const manualList = await api.lists.create({
      name: "DepthBaseManual",
      type: "manual",
      icon: "📋",
    });
    await api.lists.addToList({
      listId: manualList.id,
      bookmarkId: bookmark.id,
    });

    const maxVisitedLists = 30;
    const overLimitChainLength = maxVisitedLists + 1;

    for (let i = overLimitChainLength; i >= 2; i--) {
      await api.lists.create({
        name: `DepthL${i}`,
        type: "smart",
        query:
          i === overLimitChainLength
            ? "list:DepthBaseManual"
            : `list:DepthL${i + 1}`,
        icon: "D",
      });
    }

    const depthRoot = await api.lists.create({
      name: "DepthL1",
      type: "smart",
      query: "list:DepthL2",
      icon: "D",
    });

    const bookmarksInRoot = await api.bookmarks.getBookmarks({
      listId: depthRoot.id,
    });

    expect(bookmarksInRoot.bookmarks.length).toBe(0);
  });

  test<CustomTestContext>("smart list references non-existent list returns empty", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create a bookmark
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Test bookmark",
    });

    // Create a smart list that references a non-existent list
    const smartList = await api.lists.create({
      name: "RefNonExistent",
      type: "smart",
      query: "list:NonExistentList",
      icon: "❓",
    });

    // Should return empty since the referenced list doesn't exist
    const bookmarks = await api.bookmarks.getBookmarks({
      listId: smartList.id,
    });

    expect(bookmarks.bookmarks.length).toBe(0);
  });

  test<CustomTestContext>("smart list can reference manual list", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];

    // Create bookmarks
    const bookmark1 = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Bookmark in manual list",
    });
    const bookmark2 = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Bookmark not in list",
    });

    // Create a manual list and add bookmark1
    const manualList = await api.lists.create({
      name: "ManualList",
      type: "manual",
      icon: "📋",
    });
    await api.lists.addToList({
      listId: manualList.id,
      bookmarkId: bookmark1.id,
    });

    // Create a smart list that references the manual list
    const smartList = await api.lists.create({
      name: "SmartRefManual",
      type: "smart",
      query: "list:ManualList",
      icon: "🔗",
    });

    // Get bookmarks from the smart list
    const bookmarksInSmartList = await api.bookmarks.getBookmarks({
      listId: smartList.id,
    });

    // Should contain only bookmark1
    expect(bookmarksInSmartList.bookmarks.length).toBe(1);
    expect(bookmarksInSmartList.bookmarks[0].id).toBe(bookmark1.id);

    // Verify bookmark2 is not in the smart list
    expect(
      bookmarksInSmartList.bookmarks.find((b) => b.id === bookmark2.id),
    ).toBeUndefined();
  });
});

describe("lists.stats", () => {
  test<CustomTestContext>("counts manual, shared, tag, broken-link, and self-referencing smart lists accurately", async ({
    apiCallers,
    db,
  }) => {
    const ownerApi = apiCallers[0];
    const otherApi = apiCallers[1];
    const owner = await ownerApi.users.whoami();

    // Owned manual lists (one populated, one empty)
    const manualList = await ownerApi.lists.create({
      name: "Manual",
      type: "manual",
      icon: "📚",
    });
    const emptyManualList = await ownerApi.lists.create({
      name: "Empty Manual",
      type: "manual",
      icon: "📭",
    });

    // Shared manual list owned by otherApi
    const sharedList = await otherApi.lists.create({
      name: "Shared Manual",
      type: "manual",
      icon: "🤝",
    });
    const otherBookmark = await otherApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://other.example.com/broken",
    });
    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: "failure", crawlStatusCode: 500 })
      .where(eq(bookmarkLinks.id, otherBookmark.id));
    await otherApi.bookmarks.updateTags({
      bookmarkId: otherBookmark.id,
      attach: [{ tagName: "tech", attachedBy: "human" }],
      detach: [],
    });
    await otherApi.lists.addToList({
      listId: sharedList.id,
      bookmarkId: otherBookmark.id,
    });
    await shareList(otherApi, ownerApi, sharedList.id, "viewer");

    // Unshared list owned by otherApi (must not appear in owner's stats)
    const unsharedOtherList = await otherApi.lists.create({
      name: "Private Other",
      type: "manual",
      icon: "🔒",
    });

    // Owner bookmarks:
    // b1: healthy link (200) tagged with both "tech" and "TECH" (must count once!)
    const b1 = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/ok",
    });
    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: "success", crawlStatusCode: 200 })
      .where(eq(bookmarkLinks.id, b1.id));
    await ownerApi.lists.addToList({
      listId: manualList.id,
      bookmarkId: b1.id,
    });

    // b2: broken link via crawlStatus = 'failure' (even with 200 code)
    const b2 = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/fail",
    });
    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: "failure", crawlStatusCode: 200 })
      .where(eq(bookmarkLinks.id, b2.id));

    // b3: broken link via crawlStatusCode > 299 (404)
    const b3 = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/404",
    });
    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: "success", crawlStatusCode: 404 })
      .where(eq(bookmarkLinks.id, b3.id));

    // b4: broken link via crawlStatusCode < 200 (199)
    const b4 = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/199",
    });
    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: "pending", crawlStatusCode: 199 })
      .where(eq(bookmarkLinks.id, b4.id));

    // b5: non-link text bookmark
    const b5 = await ownerApi.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "Just text",
    });

    // Insert case-variant tags directly so b1 has both "tech" and "TECH",
    // and b2 has "TECH" only.
    await db.insert(bookmarkTags).values([
      { id: "tag-lower", name: "tech", userId: owner.id },
      { id: "tag-upper", name: "TECH", userId: owner.id },
    ]);
    await db.insert(tagsOnBookmarks).values([
      { bookmarkId: b1.id, tagId: "tag-lower", attachedBy: "human" },
      { bookmarkId: b1.id, tagId: "tag-upper", attachedBy: "human" },
      { bookmarkId: b2.id, tagId: "tag-upper", attachedBy: "human" },
    ]);

    const tagSmartList = await ownerApi.lists.create({
      name: "Tech Tag",
      type: "smart",
      query: "#Tech",
      icon: "🏷️",
    });
    const missingTagSmartList = await ownerApi.lists.create({
      name: "Missing Tag",
      type: "smart",
      query: "#does-not-exist",
      icon: "❓",
    });
    const brokenSmartList = await ownerApi.lists.create({
      name: "Broken Links",
      type: "smart",
      query: "is:broken",
      icon: "💔",
    });
    const healthySmartList = await ownerApi.lists.create({
      name: "Healthy Links",
      type: "smart",
      query: "-is:broken",
      icon: "✅",
    });
    const selfRefSmartList = await ownerApi.lists.create({
      name: "SelfRefStats",
      type: "smart",
      query: "list:SelfRefStats",
      icon: "🔄",
    });

    const { stats } = await ownerApi.lists.stats();

    expect(stats.get(manualList.id)).toBe(1);
    expect(stats.get(emptyManualList.id)).toBe(0);
    expect(stats.get(sharedList.id)).toBe(1);
    expect(stats.has(unsharedOtherList.id)).toBe(false);
    // b1 (tagged twice with case variants) + b2 = 2 distinct bookmarks
    expect(stats.get(tagSmartList.id)).toBe(2);
    expect(stats.get(missingTagSmartList.id)).toBe(0);
    // b2, b3, b4 are broken; b1 is healthy, b5 is text, otherBookmark belongs to otherApi
    expect(stats.get(brokenSmartList.id)).toBe(3);
    expect(stats.get(healthySmartList.id)).toBe(1);
    expect(stats.get(selfRefSmartList.id)).toBe(0);

    // Ensure smart list fast-path counts agree with actual bookmark queries
    for (const list of [tagSmartList, brokenSmartList, healthySmartList]) {
      const { bookmarks } = await ownerApi.bookmarks.getBookmarks({
        listId: list.id,
      });
      expect(stats.get(list.id)).toBe(bookmarks.length);
    }
    expect(b5.id).toBeDefined();
  });
});

describe("API key scopes", () => {
  const MATCH_ALL = "is:fav OR -is:fav";

  async function setup({ apiCallers, db }: CustomTestContext) {
    const owner = apiCallers[0];
    const bookmarkId = await createTestBookmark(owner);
    const [manual, target, smart] = await Promise.all([
      owner.lists.create({ name: "Manual", icon: "📋", type: "manual" }),
      owner.lists.create({ name: "Target", icon: "📋", type: "manual" }),
      owner.lists.create({
        name: "Smart",
        icon: "🧠",
        type: "smart",
        query: "is:fav",
      }),
    ]);
    await owner.lists.addToList({ listId: manual.id, bookmarkId });
    const { email } = await apiCallers[1].users.whoami();

    const withScopes = async (scopes: ZApiKeyScope[]) => {
      const { key } = await owner.apiKeys.create({
        name: scopes.join(),
        scopes,
      });
      return (await getApiKeyCallerForPlainKey(db, key)).lists;
    };

    // Everything that reads bookmark data or lets others see it.
    const reads = {
      previewSmartQuery: (api: APICallerType["lists"]) =>
        api.previewSmartQuery({ query: MATCH_ALL }),
      getRssToken: (api: APICallerType["lists"]) =>
        api.getRssToken({ listId: manual.id }),
    };
    const writes = {
      regenRssToken: (api: APICallerType["lists"]) =>
        api.regenRssToken({ listId: manual.id }),
      "publish a manual list": (api: APICallerType["lists"]) =>
        api.edit({ listId: manual.id, public: true }),
      "publish a smart list": (api: APICallerType["lists"]) =>
        api.edit({ listId: smart.id, public: true }),
      "change a query": (api: APICallerType["lists"]) =>
        api.edit({ listId: smart.id, query: MATCH_ALL }),
      "create a smart list": (api: APICallerType["lists"]) =>
        api.create({
          name: "All",
          icon: "🧠",
          type: "smart",
          query: MATCH_ALL,
        }),
      addCollaborator: (api: APICallerType["lists"]) =>
        api.addCollaborator({
          listId: manual.id,
          email: email!,
          role: "viewer",
        }),
      merge: (api: APICallerType["lists"]) =>
        api.merge({
          sourceId: manual.id,
          targetId: target.id,
          deleteSourceAfterMerge: false,
        }),
    };
    return { owner, bookmarkId, manual, smart, withScopes, reads, writes };
  }

  test<CustomTestContext>("lists scopes alone can't read or expose bookmarks", async (ctx) => {
    const { owner, manual, smart, withScopes, reads, writes } =
      await setup(ctx);
    const readKey = await withScopes(["lists:read"]);
    const writeKey = await withScopes(["lists:readwrite"]);

    for (const [name, call] of Object.entries(reads)) {
      await expect(call(readKey), name).rejects.toThrow(/bookmarks:read/);
    }
    for (const [name, call] of Object.entries({ ...reads, ...writes })) {
      await expect(call(writeKey), name).rejects.toThrow(/bookmarks:read/);
    }

    // Nothing was written before the calls were rejected.
    const { lists } = await owner.lists.list();
    expect(lists).toHaveLength(3);
    expect(lists.some((l) => l.public)).toBe(false);
    expect(lists.find((l) => l.id === smart.id)?.query).toBe("is:fav");
    expect(await owner.lists.getRssToken({ listId: manual.id })).toEqual({
      token: null,
    });
  });

  test<CustomTestContext>("bookmarks:read on top of the lists scope is enough", async (ctx) => {
    const { withScopes, reads, writes } = await setup(ctx);
    const readKey = await withScopes(["lists:read", "bookmarks:read"]);
    const writeKey = await withScopes(["lists:readwrite", "bookmarks:read"]);

    for (const [name, call] of Object.entries(reads)) {
      await expect(call(readKey), name).resolves.toBeDefined();
    }
    for (const [name, call] of Object.entries(writes)) {
      await expect(call(readKey), name).rejects.toThrow(/lists:readwrite/);
      await expect(call(writeKey), name).resolves.not.toThrow();
    }
  });

  test<CustomTestContext>("full access keys and sessions aren't affected", async (ctx) => {
    const { owner, withScopes, reads, writes } = await setup(ctx);
    const fullKey = await withScopes(["fullaccess"]);

    // Inviting the same user twice fails, so only the key does it.
    const { addCollaborator, ...repeatable } = { ...reads, ...writes };
    await expect(addCollaborator(fullKey)).resolves.toBeDefined();
    for (const [name, call] of Object.entries(repeatable)) {
      await expect(call(fullKey), name).resolves.not.toThrow();
      await expect(call(owner.lists), name).resolves.not.toThrow();
    }
  });

  test<CustomTestContext>("lists:readwrite can still manage and unshare lists", async (ctx) => {
    const { owner, bookmarkId, manual, withScopes } = await setup(ctx);
    const listId = manual.id;
    await owner.lists.edit({ listId, public: true });
    await owner.lists.regenRssToken({ listId });

    const key = await withScopes(["lists:readwrite"]);
    await key.clearRssToken({ listId });
    const edited = await key.edit({ listId, name: "Renamed", public: false });
    expect(edited).toMatchObject({ name: "Renamed", public: false });
    expect(await owner.lists.getRssToken({ listId })).toEqual({ token: null });

    const created = await key.create({ name: "New", icon: "📋" });
    await key.addToList({ listId: created.id, bookmarkId });
    await key.removeFromList({ listId: created.id, bookmarkId });
    await key.delete({ listId: created.id });
  });
});
