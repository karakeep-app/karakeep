import { describe, expect, test, vi } from "vitest";

import { createSyncQueue } from "../syncQueue";

describe("createSyncQueue", () => {
  test("a failed sync doesn't block the next one", async () => {
    const enqueue = createSyncQueue<string>();

    let failFirst!: () => void;
    const firstSync = vi.fn(
      () =>
        new Promise<string>((_, reject) => {
          failFirst = () => reject(new Error("unreachable"));
        }),
    );
    const first = enqueue("a", firstSync);
    await vi.waitFor(() => expect(firstSync).toHaveBeenCalled());
    const second = enqueue("a", async () => "synced");
    failFirst();

    await expect(first).rejects.toThrow("unreachable");
    await expect(second).resolves.toBe("synced");
  });

  test("syncs of different keys don't wait for each other", async () => {
    const enqueue = createSyncQueue<string>();

    void enqueue("a", () => new Promise(() => undefined));

    await expect(enqueue("b", async () => "synced")).resolves.toBe("synced");
  });
});
