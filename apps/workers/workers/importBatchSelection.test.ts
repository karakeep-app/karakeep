import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";

import type { DB } from "@karakeep/db";
import { getInMemoryDB } from "@karakeep/db/drizzle";
import {
  importSessions,
  importStagingBookmarks,
  users,
} from "@karakeep/db/schema";

import { selectNextImportBatch } from "./importBatchSelection";

type SessionStatus = (typeof importSessions.$inferInsert)["status"];
type StagingStatus = (typeof importStagingBookmarks.$inferInsert)["status"];

const BASE = new Date("2026-01-01T00:00:00.000Z").getTime();
const at = (seconds: number) => new Date(BASE + seconds * 1000);

let db: DB;
// staged item id -> owning user id, to check who got served.
let ownerOf: Map<string, string>;

beforeEach(() => {
  db = getInMemoryDB(true);
  ownerOf = new Map();
});

async function createUser() {
  const [user] = await db
    .insert(users)
    .values({ name: "Test", email: `${crypto.randomUUID()}@test.com` })
    .returning();
  return user.id;
}

async function createSession(
  userId: string,
  opts: { status?: SessionStatus; lastProcessedAt?: Date | null } = {},
) {
  const [session] = await db
    .insert(importSessions)
    .values({
      name: "import",
      userId,
      status: opts.status ?? "running",
      lastProcessedAt: opts.lastProcessedAt ?? null,
    })
    .returning();
  return session.id;
}

/** Stages `count` items, one second apart starting at `startAt`, in order. */
async function stageItems(
  userId: string,
  sessionId: string,
  count: number,
  opts: { startAt?: number; status?: StagingStatus } = {},
) {
  const startAt = opts.startAt ?? 0;
  const rows = await db
    .insert(importStagingBookmarks)
    .values(
      Array.from({ length: count }, (_, i) => ({
        importSessionId: sessionId,
        type: "link" as const,
        url: `https://example.com/${sessionId}/${i}`,
        status: opts.status ?? "pending",
        createdAt: at(startAt + i),
      })),
    )
    .returning({ id: importStagingBookmarks.id });
  const ids = rows.map((r) => r.id);
  for (const id of ids) {
    ownerOf.set(id, userId);
  }
  return ids;
}

/**
 * Does what the worker does with a selected batch: claims the items (moving
 * them out of "pending") and stamps their sessions' lastProcessedAt.
 */
async function serve(ids: string[], servedAt: Date) {
  const claimed = await db
    .update(importStagingBookmarks)
    .set({ status: "processing", processingStartedAt: servedAt })
    .where(inArray(importStagingBookmarks.id, ids))
    .returning({ sessionId: importStagingBookmarks.importSessionId });
  for (const sessionId of new Set(claimed.map((c) => c.sessionId))) {
    await db
      .update(importSessions)
      .set({ lastProcessedAt: servedAt })
      .where(eq(importSessions.id, sessionId));
  }
}

function countByUser(ids: string[]) {
  const counts: Record<string, number> = {};
  for (const id of ids) {
    const owner = ownerOf.get(id)!;
    counts[owner] = (counts[owner] ?? 0) + 1;
  }
  return counts;
}

describe("selectNextImportBatch", () => {
  test("users get an equal share regardless of how many sessions they have", async () => {
    const userA = await createUser();
    const userB = await createUser();
    for (let i = 0; i < 3; i++) {
      const session = await createSession(userA);
      await stageItems(userA, session, 20, { startAt: i * 100 });
    }
    const sessionB = await createSession(userB);
    await stageItems(userB, sessionB, 20, { startAt: 1000 });

    const batch = await selectNextImportBatch(db, 10);

    expect(batch).toHaveLength(10);
    expect(countByUser(batch)).toEqual({ [userA]: 5, [userB]: 5 });
  });

  test("a single batch is spread across all users with pending items", async () => {
    const userIds = [
      await createUser(),
      await createUser(),
      await createUser(),
    ];
    for (const [i, userId] of userIds.entries()) {
      const session = await createSession(userId);
      await stageItems(userId, session, 20, { startAt: i * 100 });
    }

    const batch = await selectNextImportBatch(db, 10);

    const counts = countByUser(batch);
    expect(Object.keys(counts).sort()).toEqual([...userIds].sort());
    for (const userId of userIds) {
      expect(counts[userId]).toBeGreaterThanOrEqual(3);
    }
  });

  test("the least recently served user goes first", async () => {
    const recent = await createUser();
    const stale = await createUser();
    const never = await createUser();
    await stageItems(
      recent,
      await createSession(recent, { lastProcessedAt: at(500) }),
      5,
    );
    await stageItems(
      stale,
      await createSession(stale, { lastProcessedAt: at(100) }),
      5,
    );
    await stageItems(never, await createSession(never), 5);

    const batch = await selectNextImportBatch(db, 2);

    expect(countByUser(batch)).toEqual({ [never]: 1, [stale]: 1 });
  });

  test("items within a session come out oldest first", async () => {
    const userId = await createUser();
    const session = await createSession(userId);
    const ids = await stageItems(userId, session, 8);

    expect(await selectNextImportBatch(db, 5)).toEqual(ids.slice(0, 5));
  });

  test("only pending items from active sessions are selected", async () => {
    const userId = await createUser();
    const pendingIds = [
      ...(await stageItems(
        userId,
        await createSession(userId, { status: "pending" }),
        2,
      )),
      ...(await stageItems(
        userId,
        await createSession(userId, { status: "running" }),
        2,
        { startAt: 10 },
      )),
    ];
    for (const status of ["staging", "paused", "completed"] as const) {
      await stageItems(userId, await createSession(userId, { status }), 2, {
        startAt: 20,
      });
    }
    const running = await createSession(userId, { status: "running" });
    for (const status of ["processing", "completed", "failed"] as const) {
      await stageItems(userId, running, 2, { startAt: 30, status });
    }

    const batch = await selectNextImportBatch(db, 50);

    expect([...batch].sort()).toEqual([...pendingIds].sort());
  });

  test("a large session doesn't crowd out a small one", async () => {
    const bigUser = await createUser();
    const smallUser = await createUser();
    const bigIds = await stageItems(bigUser, await createSession(bigUser), 100);
    // Staged after all of the big session's items.
    const [smallId] = await stageItems(
      smallUser,
      await createSession(smallUser),
      1,
      { startAt: 1000 },
    );

    const batch = await selectNextImportBatch(db, 10);

    expect(batch).toHaveLength(10);
    expect(batch).toContain(smallId);
    expect(batch.filter((id) => id !== smallId)).toEqual(bigIds.slice(0, 9));
  });

  test("a user's turn is remembered after the session that took it drains", async () => {
    // User A has three one-item sessions staged before user B's import.
    const userA = await createUser();
    for (let i = 0; i < 3; i++) {
      await stageItems(userA, await createSession(userA), 1, { startAt: i });
    }
    const userB = await createUser();
    await stageItems(userB, await createSession(userB), 3, { startAt: 100 });

    const turns: string[] = [];
    for (let i = 0; i < 4; i++) {
      const batch = await selectNextImportBatch(db, 1);
      turns.push(...batch.map((id) => ownerOf.get(id)!));
      await serve(batch, at(1000 + i));
    }

    expect(turns).toEqual([userA, userB, userA, userB]);
  });

  test("successive batches serve every user before serving anyone twice", async () => {
    // Ten users with several small sessions each, and one user who started
    // importing later. Batches of 10 can't fit all 11 users at once.
    const early = [];
    for (let u = 0; u < 10; u++) {
      const userId = await createUser();
      early.push(userId);
      for (let i = 0; i < 3; i++) {
        await stageItems(userId, await createSession(userId), 1, {
          startAt: u * 10 + i,
        });
      }
    }
    const late = await createUser();
    await stageItems(late, await createSession(late), 3, { startAt: 500 });

    const first = await selectNextImportBatch(db, 10);
    expect(Object.keys(countByUser(first)).sort()).toEqual([...early].sort());
    await serve(first, at(1000));

    const second = await selectNextImportBatch(db, 10);
    expect(countByUser(second)[late]).toBe(1);
  });
});
