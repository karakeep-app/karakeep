import * as fs from "node:fs";
import * as path from "node:path";
import { eq } from "drizzle-orm";
import {
  afterAll,
  assert,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import {
  accounts,
  assets,
  AssetTypes,
  bookmarks,
  subscriptions,
  users,
} from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { CustomTestContext } from "../testUtils";
import { WRAPPED_MIN_BOOKMARKS, WRAPPED_YEAR } from "@karakeep/shared/wrapped";
import {
  CREDENTIAL_PROVIDER_ID,
  setUserPassword,
  verifyPasswordHash,
} from "../auth";
import {
  createTestUser,
  defaultBeforeEach,
  getApiCaller,
  getApiKeyCallerForPlainKey,
  getTestQueueMocks,
} from "../testUtils";

// Mock server config with email settings
vi.mock("@karakeep/shared/config", async (original) => {
  const mod = (await original()) as typeof import("@karakeep/shared/config");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  return {
    ...mod,
    default: {
      ...mod.default,
      assetsDir: fs.mkdtempSync(
        path.join(os.tmpdir(), "karakeep-users-test-assets-"),
      ),
      auth: {
        ...mod.default.auth,
        emailVerificationRequired: true,
      },
      email: {
        smtp: {
          host: "test-smtp.example.com",
          port: 587,
          secure: false,
          user: "test@example.com",
          password: "test-password",
          from: "test@example.com",
        },
      },
    },
  };
});

beforeEach<CustomTestContext>(defaultBeforeEach(false));
afterAll(async () => {
  await fs.promises.rm(serverConfig.assetsDir, {
    recursive: true,
    force: true,
  });
});

async function writeAssetFile(userId: string, assetId: string) {
  const assetDir = path.join(serverConfig.assetsDir, userId, assetId);
  await fs.promises.mkdir(assetDir, { recursive: true });
  await fs.promises.writeFile(path.join(assetDir, "asset.bin"), "asset");
}

async function assetExists(userId: string, assetId: string) {
  return fs.promises
    .access(path.join(serverConfig.assetsDir, userId, assetId, "asset.bin"))
    .then(() => true)
    .catch(() => false);
}

describe("User Routes", () => {
  test<CustomTestContext>("create user", async ({ db }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "Test123@Test.com",
      password: "pass1234",
    });

    expect(user.name).toEqual("Test User");
    // Emails are stored lowercased
    expect(user.email).toEqual("test123@test.com");

    const dbUser = await db.query.users.findFirst({
      where: eq(users.id, user.id),
    });
    expect(dbUser?.emailVerified).toBe(false);
    expect(dbUser?.bookmarkClickAction).toBe("expand_bookmark_preview");

    // The password lives in a credential account, hashed
    const userAccounts = await db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, user.id));
    expect(userAccounts).toHaveLength(1);
    expect(userAccounts[0].providerId).toBe(CREDENTIAL_PROVIDER_ID);
    expect(userAccounts[0].accountId).toBe(user.id);
    expect(userAccounts[0].password).not.toBe("pass1234");
    assert(userAccounts[0].password);
    expect(await verifyPasswordHash(userAccounts[0].password, "pass1234")).toBe(
      true,
    );
  });

  test<CustomTestContext>("create user without password has no credential account", async ({
    db,
  }) => {
    const user = await createTestUser(db, {
      name: "No Password User",
      email: "nopass@test.com",
    });

    const userAccounts = await db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, user.id));
    expect(userAccounts).toHaveLength(0);
  });

  test<CustomTestContext>("first user is admin", async ({ db }) => {
    const user1 = await createTestUser(db, {
      name: "Test User",
      email: "test123@test.com",
      password: "pass1234",
    });

    const user2 = await createTestUser(db, {
      name: "Test User",
      email: "test124@test.com",
      password: "pass1234",
    });

    // An explicit role wins over the first-user rule
    const user3 = await createTestUser(db, {
      name: "Test User",
      email: "test125@test.com",
      role: "admin",
    });

    expect(user1.role).toEqual("admin");
    expect(user2.role).toEqual("user");
    expect(user3.role).toEqual("admin");
  });

  test<CustomTestContext>("unique emails", async ({ db }) => {
    await createTestUser(db, {
      name: "Test User",
      email: "test123@test.com",
      password: "pass1234",
    });

    await expect(() =>
      createTestUser(db, {
        name: "Test User",
        email: "test123@test.com",
        password: "pass1234",
      }),
    ).rejects.toThrow(/Email is already taken/);

    // Uniqueness is case-insensitive since emails are stored lowercased
    await expect(() =>
      createTestUser(db, {
        name: "Test User",
        email: "TEST123@test.com",
        password: "pass1234",
      }),
    ).rejects.toThrow(/Email is already taken/);

    // The failed attempts must not leave credential accounts behind
    const allAccounts = await db.select().from(accounts);
    expect(allAccounts).toHaveLength(1);
  });

  test<CustomTestContext>("privacy checks", async ({ db }) => {
    const adminUser = await createTestUser(db, {
      name: "Test User",
      email: "test123@test.com",
      password: "pass1234",
    });
    const [user1, user2] = await Promise.all(
      ["test1234@test.com", "test12345@test.com"].map((e) =>
        createTestUser(db, {
          name: "Test User",
          email: e,
          password: "pass1234",
        }),
      ),
    );

    assert(adminUser.role == "admin");
    assert(user1.role == "user");
    assert(user2.role == "user");

    const user2Caller = getApiCaller(db, user2.id);

    // A normal user can't delete other users
    await expect(() =>
      user2Caller.users.delete({
        userId: user1.id,
      }),
    ).rejects.toThrow(/FORBIDDEN/);

    // A normal user can't list all users
    await expect(() => user2Caller.users.list()).rejects.toThrow(/FORBIDDEN/);
  });

  test<CustomTestContext>("admins can't delete their own account", async ({
    db,
  }) => {
    const adminUser = await createTestUser(db, {
      name: "Test User",
      email: "test123@test.com",
      password: "pass1234",
    });
    assert(adminUser.role == "admin");

    const adminCaller = getApiCaller(
      db,
      adminUser.id,
      adminUser.email,
      "admin",
    );
    await expect(() =>
      adminCaller.users.delete({ userId: adminUser.id }),
    ).rejects.toThrow(/Cannot delete own account/);

    const remaining = await db.query.users.findFirst({
      where: eq(users.id, adminUser.id),
    });
    expect(remaining).toBeDefined();
  });

  test<CustomTestContext>("get/update user settings", async ({ db }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "testupdate@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    const settings = await caller.users.settings();
    // The default settings
    expect(settings).toEqual({
      bookmarkClickAction: "expand_bookmark_preview",
      archiveDisplayBehaviour: "show",
      sidebarListOrder: null,
      timezone: "UTC",
      backupsEnabled: false,
      backupsFrequency: "weekly",
      backupsRetentionDays: 30,

      // Reader settings
      readerFontFamily: null,
      readerFontSize: null,
      readerLineHeight: null,

      // AI Settings
      autoSummarizationEnabled: null,
      autoTaggingEnabled: null,
      curatedTagIds: null,
      inferredTagLang: null,
      tagStyle: "titlecase-spaces",
    });

    // Update settings
    await caller.users.updateSettings({
      bookmarkClickAction: "expand_bookmark_preview",
      backupsEnabled: true,
      backupsFrequency: "daily",
      backupsRetentionDays: 7,

      // Reader settings
      readerFontFamily: "serif",
      readerFontSize: 12,
      readerLineHeight: 1.5,

      // AI Settings
      autoSummarizationEnabled: true,
      autoTaggingEnabled: true,
      inferredTagLang: "en",
      tagStyle: "lowercase-underscores",
    });

    // Verify updated settings
    const updatedSettings = await caller.users.settings();
    expect(updatedSettings).toEqual({
      bookmarkClickAction: "expand_bookmark_preview",
      archiveDisplayBehaviour: "show",
      sidebarListOrder: null,
      timezone: "UTC",
      backupsEnabled: true,
      backupsFrequency: "daily",
      backupsRetentionDays: 7,

      // Reader settings
      readerFontFamily: "serif",
      readerFontSize: 12,
      readerLineHeight: 1.5,

      // AI Settings
      autoSummarizationEnabled: true,
      autoTaggingEnabled: true,
      curatedTagIds: null,
      inferredTagLang: "en",
      tagStyle: "lowercase-underscores",
    });

    // Test invalid update (e.g., empty input, if schema enforces it)
    await expect(() => caller.users.updateSettings({})).rejects.toThrow(
      /No settings provided/,
    );
  });

  test<CustomTestContext>("sidebar list order is private and survives partial updates", async ({
    db,
  }) => {
    const first = await createTestUser(db, {
      name: "First",
      email: "first@example.com",
    });
    const second = await createTestUser(db, {
      name: "Second",
      email: "second@example.com",
    });
    const caller = getApiCaller(db, first.id);
    const sidebarListOrder = {
      mode: "custom" as const,
      groups: { owned: ["b", "a"], a: ["d", "c"], shared: ["f", "e"] },
    };
    await caller.users.updateSettings({ sidebarListOrder });
    await caller.users.updateSettings({ timezone: "Asia/Tokyo" });

    expect(
      (await getApiCaller(db, first.id).users.settings()).sidebarListOrder,
    ).toEqual(sidebarListOrder);
    expect(
      (await getApiCaller(db, second.id).users.settings()).sidebarListOrder,
    ).toBeNull();

    // Another device can change the sort or one parent without knowing
    // which groups were reordered since it last loaded the settings.
    const otherDevice = getApiCaller(db, first.id);
    await otherDevice.users.updateSettings({
      sidebarListOrder: { mode: "count", groups: {} },
    });
    expect((await caller.users.settings()).sidebarListOrder).toEqual({
      ...sidebarListOrder,
      mode: "count",
    });
    await otherDevice.users.updateSettings({
      sidebarListOrder: { mode: "custom", groups: { a: ["c", "d"] } },
    });
    expect((await caller.users.settings()).sidebarListOrder).toEqual({
      mode: "custom",
      groups: { ...sidebarListOrder.groups, a: ["c", "d"] },
    });

    await caller.users.updateSettings({ sidebarListOrder: null });
    expect((await caller.users.settings()).sidebarListOrder).toBeNull();
  });

  test<CustomTestContext>("update profile name", async ({ db }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "testprofile@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    await caller.users.updateProfile({ name: "  New Name  " });
    const whoami = await caller.users.whoami();
    expect(whoami.name).toEqual("New Name");
    expect(whoami.email).toEqual("testprofile@test.com");

    await expect(() =>
      caller.users.updateProfile({ name: "   " }),
    ).rejects.toThrow(/Name can't be empty/);
    await expect(() =>
      caller.users.updateProfile({ name: "<script>hi</script>" }),
    ).rejects.toThrow(/invalid characters/);
  });

  test<CustomTestContext>("user stats - empty user", async ({ db }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "stats@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    const stats = await caller.users.stats();

    // All stats should be zero for a new user
    expect(stats.numBookmarks).toBe(0);
    expect(stats.numFavorites).toBe(0);
    expect(stats.numArchived).toBe(0);
    expect(stats.numTags).toBe(0);
    expect(stats.numLists).toBe(0);
    expect(stats.numHighlights).toBe(0);
    expect(stats.bookmarksByType).toEqual({ link: 0, text: 0, asset: 0 });
    expect(stats.topDomains).toEqual([]);
    expect(stats.totalAssetSize).toBe(0);
    expect(stats.assetsByType).toEqual([]);
    expect(stats.tagUsage).toEqual([]);
    expect(stats.bookmarkingActivity.thisWeek).toBe(0);
    expect(stats.bookmarkingActivity.thisMonth).toBe(0);
    expect(stats.bookmarkingActivity.thisYear).toBe(0);
    expect(stats.bookmarkingActivity.byHour).toHaveLength(24);
    expect(stats.bookmarkingActivity.byDayOfWeek).toHaveLength(7);

    // All hours and days should have 0 count
    stats.bookmarkingActivity.byHour.forEach((hour, index) => {
      expect(hour.hour).toBe(index);
      expect(hour.count).toBe(0);
    });
    stats.bookmarkingActivity.byDayOfWeek.forEach((day, index) => {
      expect(day.day).toBe(index);
      expect(day.count).toBe(0);
    });
  });

  test<CustomTestContext>("user stats - with data", async ({ db }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "statsdata@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    // Create test bookmarks
    const bookmark1 = await caller.bookmarks.createBookmark({
      url: "https://example.com/page1",
      type: BookmarkTypes.LINK,
    });

    const bookmark2 = await caller.bookmarks.createBookmark({
      url: "https://google.com/search",
      type: BookmarkTypes.LINK,
    });

    await caller.bookmarks.createBookmark({
      text: "Test note content",
      type: BookmarkTypes.TEXT,
    });

    // Create tags
    const tag1 = await caller.tags.create({ name: "tech" });
    const tag2 = await caller.tags.create({ name: "work" });

    // Create lists
    await caller.lists.create({
      name: "Test List",
      icon: "📚",
      type: "manual",
    });

    // Archive one bookmark
    await caller.bookmarks.updateBookmark({
      bookmarkId: bookmark1.id,
      archived: true,
    });

    // Favorite one bookmark
    await caller.bookmarks.updateBookmark({
      bookmarkId: bookmark2.id,
      favourited: true,
    });

    // Add tags to bookmarks
    await caller.bookmarks.updateTags({
      bookmarkId: bookmark1.id,
      attach: [{ tagId: tag1.id }],
      detach: [],
    });

    await caller.bookmarks.updateTags({
      bookmarkId: bookmark2.id,
      attach: [{ tagId: tag1.id }, { tagId: tag2.id }],
      detach: [],
    });

    // Create highlights
    await caller.highlights.create({
      bookmarkId: bookmark1.id,
      startOffset: 0,
      endOffset: 10,
      text: "highlighted text",
      note: "test note",
    });

    // Insert test assets directly into DB
    await db.insert(assets).values([
      {
        id: "asset1",
        assetType: AssetTypes.LINK_SCREENSHOT,
        size: 1024,
        contentType: "image/png",
        bookmarkId: bookmark1.id,
        userId: user.id,
      },
      {
        id: "asset2",
        assetType: AssetTypes.LINK_BANNER_IMAGE,
        size: 2048,
        contentType: "image/jpeg",
        bookmarkId: bookmark2.id,
        userId: user.id,
      },
    ]);

    const stats = await caller.users.stats();

    // Verify basic counts
    expect(stats.numBookmarks).toBe(3);
    expect(stats.numFavorites).toBe(1);
    expect(stats.numArchived).toBe(1);
    expect(stats.numTags).toBe(2);
    expect(stats.numLists).toBe(1);
    expect(stats.numHighlights).toBe(1);

    // Verify bookmark types
    expect(stats.bookmarksByType.link).toBe(2);
    expect(stats.bookmarksByType.text).toBe(1);
    expect(stats.bookmarksByType.asset).toBe(0);

    // Verify top domains
    expect(stats.topDomains).toHaveLength(2);
    expect(
      stats.topDomains.find((d) => d.domain === "example.com"),
    ).toBeTruthy();
    expect(
      stats.topDomains.find((d) => d.domain === "google.com"),
    ).toBeTruthy();

    // Verify asset stats
    expect(stats.totalAssetSize).toBe(3072); // 1024 + 2048
    expect(stats.assetsByType).toHaveLength(2);

    const screenshotAsset = stats.assetsByType.find(
      (a) => a.type === AssetTypes.LINK_SCREENSHOT,
    );
    expect(screenshotAsset?.count).toBe(1);
    expect(screenshotAsset?.totalSize).toBe(1024);

    const bannerAsset = stats.assetsByType.find(
      (a) => a.type === AssetTypes.LINK_BANNER_IMAGE,
    );
    expect(bannerAsset?.count).toBe(1);
    expect(bannerAsset?.totalSize).toBe(2048);

    // Verify tag usage
    expect(stats.tagUsage).toHaveLength(2);
    const techTag = stats.tagUsage.find((t) => t.name === "tech");
    const workTag = stats.tagUsage.find((t) => t.name === "work");
    expect(techTag?.count).toBe(2); // Used in 2 bookmarks
    expect(workTag?.count).toBe(1); // Used in 1 bookmark

    // Verify activity stats (should be > 0 since we just created bookmarks)
    expect(stats.bookmarkingActivity.thisWeek).toBe(3);
    expect(stats.bookmarkingActivity.thisMonth).toBe(3);
    expect(stats.bookmarkingActivity.thisYear).toBe(3);

    // Verify hour/day arrays are properly structured
    expect(stats.bookmarkingActivity.byHour).toHaveLength(24);
    expect(stats.bookmarkingActivity.byDayOfWeek).toHaveLength(7);
  });

  test<CustomTestContext>("user stats - privacy isolation", async ({ db }) => {
    // Create two users
    const user1 = await createTestUser(db, {
      name: "User 1",
      email: "user1@test.com",
      password: "pass1234",
    });

    const user2 = await createTestUser(db, {
      name: "User 2",
      email: "user2@test.com",
      password: "pass1234",
    });

    const caller1 = getApiCaller(db, user1.id);
    const caller2 = getApiCaller(db, user2.id);

    // User 1 creates some bookmarks
    const bookmark1 = await caller1.bookmarks.createBookmark({
      url: "https://user1.com",
      type: BookmarkTypes.LINK,
    });

    const tag1 = await caller1.tags.create({ name: "user1tag" });

    // Attach tag to bookmark
    await caller1.bookmarks.updateTags({
      bookmarkId: bookmark1.id,
      attach: [{ tagId: tag1.id }],
      detach: [],
    });

    // User 2 creates different bookmarks
    const bookmark2 = await caller2.bookmarks.createBookmark({
      url: "https://user2.com",
      type: BookmarkTypes.LINK,
    });

    const tag2 = await caller2.tags.create({ name: "user2tag" });

    // Attach tag to bookmark
    await caller2.bookmarks.updateTags({
      bookmarkId: bookmark2.id,
      attach: [{ tagId: tag2.id }],
      detach: [],
    });

    // Get stats for both users
    const stats1 = await caller1.users.stats();
    const stats2 = await caller2.users.stats();

    // Each user should only see their own data
    expect(stats1.numBookmarks).toBe(1);
    expect(stats1.numTags).toBe(1);
    expect(stats1.topDomains[0]?.domain).toBe("user1.com");
    expect(stats1.tagUsage[0]?.name).toBe("user1tag");

    expect(stats2.numBookmarks).toBe(1);
    expect(stats2.numTags).toBe(1);
    expect(stats2.topDomains[0]?.domain).toBe("user2.com");
    expect(stats2.tagUsage[0]?.name).toBe("user2tag");

    // Users should not see each other's data
    expect(stats1.topDomains.find((d) => d.domain === "user2.com")).toBeFalsy();
    expect(stats2.topDomains.find((d) => d.domain === "user1.com")).toBeFalsy();
  });

  test<CustomTestContext>("user stats - activity time patterns", async ({
    db,
  }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "timepatterns@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    // Create bookmarks with specific timestamps
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    // Insert bookmarks directly with specific timestamps
    await db
      .insert(bookmarks)
      .values([
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: now,
          archived: false,
          favourited: false,
        },
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: oneDayAgo,
          archived: false,
          favourited: false,
        },
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: oneWeekAgo,
          archived: false,
          favourited: false,
        },
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: oneMonthAgo,
          archived: false,
          favourited: false,
        },
      ])
      .returning();

    const stats = await caller.users.stats();

    // Verify activity counts based on time periods
    expect(stats.bookmarkingActivity.thisWeek).toBeGreaterThanOrEqual(2); // now + oneDayAgo
    expect(stats.bookmarkingActivity.thisMonth).toBeGreaterThanOrEqual(3); // now + oneDayAgo + oneWeekAgo
    expect(stats.bookmarkingActivity.thisYear).toBe(4); // All bookmarks

    // Verify that hour and day arrays have proper structure
    expect(
      stats.bookmarkingActivity.byHour.every(
        (h) => typeof h.hour === "number" && h.hour >= 0 && h.hour <= 23,
      ),
    ).toBe(true);

    expect(
      stats.bookmarkingActivity.byDayOfWeek.every(
        (d) => typeof d.day === "number" && d.day >= 0 && d.day <= 6,
      ),
    ).toBe(true);
  });

  test<CustomTestContext>("user stats - activity in the user's timezone", async ({
    db,
  }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "statstz@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);
    await caller.users.updateSettings({ timezone: "Asia/Tokyo" });

    await db.insert(bookmarks).values(
      [
        // Sunday Mar 1 at 23:00 in Tokyo.
        "2026-03-01T14:00:00Z",
        // Monday Mar 2 at 00:30 in Tokyo.
        "2026-03-01T15:30:00Z",
        // Saturday Mar 7 at 12:00 in Tokyo.
        "2026-03-07T03:00:00Z",
      ].map((ts) => ({
        userId: user.id,
        type: BookmarkTypes.TEXT as const,
        createdAt: new Date(ts),
      })),
    );

    const { byHour, byDayOfWeek } = (await caller.users.stats())
      .bookmarkingActivity;

    expect(byHour.filter((h) => h.count > 0)).toEqual([
      { hour: 0, count: 1 },
      { hour: 12, count: 1 },
      { hour: 23, count: 1 },
    ]);
    expect(byDayOfWeek.filter((d) => d.count > 0)).toEqual([
      { day: 0, count: 1 },
      { day: 1, count: 1 },
      { day: 6, count: 1 },
    ]);
  });

  test<CustomTestContext>("bookmark counts", async ({ db }) => {
    const user1 = await createTestUser(db, {
      name: "User 1",
      email: "counts1@test.com",
      password: "pass1234",
    });
    const user2 = await createTestUser(db, {
      name: "User 2",
      email: "counts2@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user1.id);

    // Empty account returns zeroes even when another user has bookmarks.
    await db.insert(bookmarks).values([
      {
        userId: user2.id,
        type: BookmarkTypes.LINK,
        archived: true,
        favourited: true,
      },
    ]);

    expect(await caller.users.bookmarkCounts()).toEqual({
      numBookmarks: 0,
      numFavorites: 0,
      numArchived: 0,
    });

    await db.insert(bookmarks).values([
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: false,
        favourited: true,
      },
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: true,
        favourited: false,
      },
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: true,
        favourited: true,
      },
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: false,
        favourited: false,
      },
    ]);

    expect(await caller.users.bookmarkCounts()).toEqual({
      numBookmarks: 4,
      numFavorites: 2,
      numArchived: 2,
    });
  });

  describe("Delete Account", () => {
    test<CustomTestContext>("deleteAccount - with password", async ({ db }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "deleteaccount@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");
      const { searchIndexingEnqueue, embeddingsEnqueue } = getTestQueueMocks();
      searchIndexingEnqueue.mockClear();
      embeddingsEnqueue.mockClear();

      await caller.users.deleteAccount({
        password: "pass1234",
      });

      // Verify user is deleted
      const deletedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, user.id));
      expect(deletedUser).toHaveLength(0);

      // Verify the user's documents get purged from the search index and
      // the vector store
      expect(searchIndexingEnqueue).toHaveBeenCalledWith(
        { userId: user.id, type: "delete_user" },
        expect.anything(),
      );
      expect(embeddingsEnqueue).toHaveBeenCalledWith(
        { userId: user.id, type: "delete_user" },
        expect.anything(),
      );
    });

    test<CustomTestContext>("deleteAccount refuses active Stripe subscription", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "deletepaidaccount@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      await db.insert(subscriptions).values({
        userId: user.id,
        stripeCustomerId: "cus_123",
        stripeSubscriptionId: "sub_123",
        status: "active",
        tier: "paid",
      });

      await expect(() =>
        caller.users.deleteAccount({
          password: "pass1234",
        }),
      ).rejects.toThrow(
        /Can't delete user while subscription is active. Please cancel your subscription first and try again./,
      );

      const deletedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, user.id));
      expect(deletedUser).toHaveLength(1);
    });

    test<CustomTestContext>("deleteAccount refuses past_due Stripe subscription", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "deletepastdueaccount@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      await db.insert(subscriptions).values({
        userId: user.id,
        stripeCustomerId: "cus_123",
        stripeSubscriptionId: "sub_123",
        status: "past_due",
        tier: "paid",
      });

      await expect(() =>
        caller.users.deleteAccount({
          password: "pass1234",
        }),
      ).rejects.toThrow(
        /Can't delete user while subscription is active. Please cancel your subscription first and try again./,
      );

      const deletedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, user.id));
      expect(deletedUser).toHaveLength(1);
    });

    test<CustomTestContext>("deleteAccount - wrong password", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "wrongdeletepass@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      await expect(() =>
        caller.users.deleteAccount({
          password: "wrongpassword",
        }),
      ).rejects.toThrow();
    });

    test<CustomTestContext>("deleteAccount - OAuth user (no password)", async ({
      db,
    }) => {
      // OAuth users have no credential account
      await db.insert(users).values({
        name: "OAuth User",
        email: "oauthdelete@test.com",
      });

      const oauthUser = await db
        .select()
        .from(users)
        .where(eq(users.email, "oauthdelete@test.com"))
        .then((rows) => rows[0]);

      const caller = getApiCaller(db, oauthUser.id, oauthUser.email, "user");

      await caller.users.deleteAccount({});

      // Verify user is deleted
      const deletedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, oauthUser.id));
      expect(deletedUser).toHaveLength(0);
    });

    test.for([
      { account: "OAuth", password: undefined },
      { account: "local", password: "pass1234" },
    ])(
      "deleteAccount - limited API key can't delete $account account",
      async ({ password }, context) => {
        const { db } = context as unknown as CustomTestContext;
        const user = await createTestUser(db, {
          name: "Limited Key User",
          email: "limitedkeydelete@test.com",
          password,
        });
        const { key } = await getApiCaller(
          db,
          user.id,
          user.email,
        ).apiKeys.create({
          name: "limited",
          scopes: ["users:readwrite", "admin:users:readwrite"],
        });
        const caller = await getApiKeyCallerForPlainKey(db, key);

        // The key still works for the other user endpoints
        await expect(caller.users.whoami()).resolves.toMatchObject({
          id: user.id,
        });
        await expect(
          caller.users.deleteAccount({ password }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });

        expect(
          await db.select().from(users).where(eq(users.id, user.id)),
        ).toHaveLength(1);
      },
    );

    // Released mobile apps delete accounts with a key they got from
    // apiKeys.exchange without asking for scopes.
    test<CustomTestContext>("deleteAccount - API key from the mobile sign in", async ({
      db,
      unauthedAPICaller,
    }) => {
      const user = await createTestUser(db, {
        name: "Mobile User",
        email: "mobiledelete@test.com",
        password: "pass1234",
      });
      await db
        .update(users)
        .set({ emailVerified: true })
        .where(eq(users.id, user.id));
      const { key } = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Mobile App",
        email: user.email,
        password: "pass1234",
      });
      const caller = await getApiKeyCallerForPlainKey(db, key);

      // The password is still required
      await expect(caller.users.deleteAccount({})).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      await caller.users.deleteAccount({ password: "pass1234" });

      expect(
        await db.select().from(users).where(eq(users.id, user.id)),
      ).toHaveLength(0);
    });

    test<CustomTestContext>("deleteAccount - full access API key of an OAuth user", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "OAuth User",
        email: "oauthfullkeydelete@test.com",
      });
      const { key } = await getApiCaller(
        db,
        user.id,
        user.email,
      ).apiKeys.create({ name: "full" });
      const caller = await getApiKeyCallerForPlainKey(db, key);

      await caller.users.deleteAccount({});

      expect(
        await db.select().from(users).where(eq(users.id, user.id)),
      ).toHaveLength(0);
    });
  });

  describe("Update Avatar", () => {
    test<CustomTestContext>("updateAvatar - promotes unknown asset", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Avatar Reject",
        email: "avatar-reject@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      await db.insert(assets).values({
        id: "avatar-asset-2",
        assetType: AssetTypes.UNKNOWN,
        userId: user.id,
        contentType: "image/png",
        size: 12,
        fileName: "avatar.png",
        bookmarkId: null,
      });

      await caller.users.updateAvatar({ assetId: "avatar-asset-2" });

      const updatedAsset = await db
        .select()
        .from(assets)
        .where(eq(assets.id, "avatar-asset-2"))
        .then((rows) => rows[0]);

      expect(updatedAsset?.assetType).toBe(AssetTypes.AVATAR);
    });

    test<CustomTestContext>("updateAvatar - deletes avatar asset", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Avatar Delete",
        email: "avatar-delete@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      await db.insert(assets).values({
        id: "avatar-asset-3",
        assetType: AssetTypes.UNKNOWN,
        userId: user.id,
        contentType: "image/png",
        size: 12,
        fileName: "avatar.png",
        bookmarkId: null,
      });
      await writeAssetFile(user.id, "avatar-asset-3");

      await caller.users.updateAvatar({ assetId: "avatar-asset-3" });
      await caller.users.updateAvatar({ assetId: null });

      const updatedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, user.id))
        .then((rows) => rows[0]);
      const remainingAsset = await db
        .select()
        .from(assets)
        .where(eq(assets.id, "avatar-asset-3"))
        .then((rows) => rows[0]);

      expect(updatedUser?.image).toBeNull();
      expect(remainingAsset).toBeUndefined();
      expect(await assetExists(user.id, "avatar-asset-3")).toBe(false);
    });

    test<CustomTestContext>("updateAvatar - does not delete files referenced by an untrusted image", async ({
      db,
    }) => {
      const victim = await createTestUser(db, {
        name: "Avatar Victim",
        email: "avatar-victim@test.com",
        password: "pass1234",
      });
      const attacker = await createTestUser(db, {
        name: "Avatar Attacker",
        email: "avatar-attacker@test.com",
        password: "pass1234",
      });
      await writeAssetFile(victim.id, "victim-asset");
      // e.g. set through a client-supplied `image` at sign up
      await db
        .update(users)
        .set({ image: `../${victim.id}/victim-asset` })
        .where(eq(users.id, attacker.id));
      const caller = getApiCaller(
        db,
        attacker.id,
        attacker.email,
        attacker.role || "user",
      );

      await caller.users.updateAvatar({ assetId: null });

      const updatedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, attacker.id))
        .then((rows) => rows[0]);

      expect(updatedUser?.image).toBeNull();
      expect(await assetExists(victim.id, "victim-asset")).toBe(true);
    });
  });

  describe("Who Am I", () => {
    test<CustomTestContext>("whoami - returns user info", async ({ db }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "whoami@test.com",
        password: "pass1234",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      const whoami = await caller.users.whoami();

      expect(whoami.id).toBe(user.id);
      expect(whoami.name).toBe("Test User");
      expect(whoami.email).toBe("whoami@test.com");
      expect(whoami.localUser).toBe(true);
    });

    test<CustomTestContext>("whoami - OAuth user", async ({ db }) => {
      // OAuth users only have a non-credential account
      await db.insert(users).values({
        name: "OAuth User",
        email: "oauthwhoami@test.com",
      });

      const oauthUser = await db
        .select()
        .from(users)
        .where(eq(users.email, "oauthwhoami@test.com"))
        .then((rows) => rows[0]);

      await db.insert(accounts).values({
        userId: oauthUser.id,
        providerId: "custom",
        accountId: "oauth-account-id",
      });

      const caller = getApiCaller(db, oauthUser.id, oauthUser.email, "user");

      const whoami = await caller.users.whoami();

      expect(whoami.id).toBe(oauthUser.id);
      expect(whoami.name).toBe("OAuth User");
      expect(whoami.email).toBe("oauthwhoami@test.com");
      expect(whoami.localUser).toBe(false);
    });

    test<CustomTestContext>("whoami - becomes local once a password is set", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Late Password",
        email: "latepassword@test.com",
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      expect((await caller.users.whoami()).localUser).toBe(false);

      await setUserPassword(db, user.id, "pass1234");

      expect((await caller.users.whoami()).localUser).toBe(true);
    });

    test<CustomTestContext>("whoami - credential account without password is not local", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Empty Credential",
        email: "emptycredential@test.com",
      });
      await db.insert(accounts).values({
        userId: user.id,
        providerId: CREDENTIAL_PROVIDER_ID,
        accountId: user.id,
        password: null,
      });
      const caller = getApiCaller(db, user.id, user.email, user.role || "user");

      expect((await caller.users.whoami()).localUser).toBe(false);
    });
  });
});

describe("Wrapped", () => {
  async function insertBookmarksAt(
    db: CustomTestContext["db"],
    userId: string,
    timestamps: string[],
  ) {
    await db.insert(bookmarks).values(
      timestamps.map((ts) => ({
        userId,
        type: BookmarkTypes.TEXT as const,
        createdAt: new Date(ts),
        archived: false,
        favourited: false,
      })),
    );
  }

  test<CustomTestContext>("is only offered above the threshold", async ({
    db,
  }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "wrapped-window@test.com",
      password: "pass1234",
    });
    const otherUser = await createTestUser(db, {
      name: "Other User",
      email: "wrapped-other@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    // Empty account
    expect(await caller.users.hasWrapped()).toBe(false);

    // Bookmarks outside WRAPPED_YEAR or belonging to another user don't count.
    await insertBookmarksAt(db, user.id, [
      `${WRAPPED_YEAR - 1}-12-31T23:59:59Z`,
      `${WRAPPED_YEAR + 1}-01-01T00:00:00Z`,
    ]);
    await insertBookmarksAt(
      db,
      otherUser.id,
      Array.from(
        { length: WRAPPED_MIN_BOOKMARKS },
        (_, i) =>
          `${WRAPPED_YEAR}-02-${String(i + 1).padStart(2, "0")}T12:00:00Z`,
      ),
    );

    await insertBookmarksAt(
      db,
      user.id,
      Array.from(
        { length: WRAPPED_MIN_BOOKMARKS - 1 },
        (_, i) =>
          `${WRAPPED_YEAR}-03-${String(i + 1).padStart(2, "0")}T12:00:00Z`,
      ),
    );

    expect(await caller.users.hasWrapped()).toBe(false);

    // Exactly WRAPPED_MIN_BOOKMARKS crosses the threshold.
    await insertBookmarksAt(db, user.id, [`${WRAPPED_YEAR}-04-01T12:00:00Z`]);
    expect(await caller.users.hasWrapped()).toBe(true);

    // Well above the threshold stays true.
    await insertBookmarksAt(
      db,
      user.id,
      Array.from(
        { length: 5 },
        (_, i) =>
          `${WRAPPED_YEAR}-05-${String(i + 1).padStart(2, "0")}T12:00:00Z`,
      ),
    );
    expect(await caller.users.hasWrapped()).toBe(true);
  });

  test<CustomTestContext>("hasWrapped respects the user's timezone at year boundaries", async ({
    db,
  }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "wrapped-has-tz@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);

    await insertBookmarksAt(db, user.id, [
      // Jan 1 01:00 in Asia/Tokyo of WRAPPED_YEAR, but Dec 31 of WRAPPED_YEAR - 1 in UTC.
      `${WRAPPED_YEAR - 1}-12-31T16:00:00Z`,
      ...Array.from(
        { length: WRAPPED_MIN_BOOKMARKS - 1 },
        (_, i) =>
          `${WRAPPED_YEAR}-06-${String(i + 1).padStart(2, "0")}T12:00:00Z`,
      ),
    ]);

    expect(await caller.users.hasWrapped()).toBe(false);

    await caller.users.updateSettings({ timezone: "Asia/Tokyo" });
    expect(await caller.users.hasWrapped()).toBe(true);
  });

  test<CustomTestContext>("buckets saves by the user's timezone", async ({
    db,
  }) => {
    const user = await createTestUser(db, {
      name: "Test User",
      email: "wrapped-tz@test.com",
      password: "pass1234",
    });
    const caller = getApiCaller(db, user.id);
    await caller.users.updateSettings({ timezone: "Asia/Tokyo" });

    const Y = WRAPPED_YEAR;
    await insertBookmarksAt(db, user.id, [
      // Dec 31 at 20:00 in Tokyo of the previous year: not in the recap.
      `${Y - 1}-12-31T11:00:00Z`,
      // Jan 1 at 01:00 in Tokyo: the first save of the year.
      `${Y - 1}-12-31T16:00:00Z`,
      // A three day streak: Mar 1-3 in Tokyo, two saves on Mar 2.
      `${Y}-02-28T23:30:00Z`,
      `${Y}-03-01T22:00:00Z`,
      `${Y}-03-02T01:00:00Z`,
      `${Y}-03-02T16:00:00Z`,
      // Jan 1 at 08:00 in Tokyo of the next year: not in the recap.
      `${Y}-12-31T23:00:00Z`,
    ]);

    const stats = await caller.users.wrapped();

    expect(stats.year).toBe(Y);
    expect(stats.totalBookmarks).toBe(5);
    expect(stats.firstBookmark?.createdAt).toEqual(
      new Date(`${Y - 1}-12-31T16:00:00Z`),
    );
    expect(stats.dailyActivity).toEqual([
      { date: `${Y}-01-01`, count: 1 },
      { date: `${Y}-03-01`, count: 1 },
      { date: `${Y}-03-02`, count: 2 },
      { date: `${Y}-03-03`, count: 1 },
    ]);
    expect(stats.mostActiveDay).toEqual({ date: `${Y}-03-02`, count: 2 });
    expect(stats.activeDays).toBe(4);
    expect(stats.longestStreak).toBe(3);
    expect(stats.monthlyActivity[0].count).toBe(1);
    expect(stats.monthlyActivity[2].count).toBe(4);
    expect(stats.hourlyActivity).toHaveLength(24);
    // Tokyo wall clock: 01:00, 08:30, 07:00, 10:00, 01:00.
    expect(stats.hourlyActivity[1]).toBe(2);
    expect(stats.hourlyActivity[7]).toBe(1);
    expect(stats.hourlyActivity[8]).toBe(1);
    expect(stats.hourlyActivity[10]).toBe(1);
    expect(stats.peakHour).toBe(1);
  });
});
