import { expect, test, vi } from "vitest";

import { assets, AssetTypes, backupsTable } from "@karakeep/db/schema";
import { deleteAsset } from "@karakeep/shared-server/assetdb";

import type { AuthedContext } from "../index";
import { getTestDB, seedUsers } from "../testUtils";
import { Backup } from "./backups";

vi.mock("@karakeep/shared-server/assetdb", async (original) => ({
  ...(await original<typeof import("@karakeep/shared-server/assetdb")>()),
  deleteAsset: vi.fn(),
}));

test("deleting a backup also removes an asset attached after the backup was loaded", async () => {
  const db = getTestDB();
  const [user] = await seedUsers(db);
  const ctx: AuthedContext = {
    db,
    user,
    auth: { type: "session" },
    req: { ip: null },
  };
  const worker = await Backup.create(ctx);
  const pending = await Backup.fromId(ctx, worker.id);

  const assetId = "backup-zip";
  await db.insert(assets).values({
    id: assetId,
    assetType: AssetTypes.BACKUP,
    size: 42,
    userId: user.id,
  });
  await worker.update({ status: "success", assetId });

  // A failed storage delete must leave the backup available for retry.
  vi.mocked(deleteAsset).mockRejectedValueOnce(new Error("Storage offline"));
  await expect(pending.delete()).rejects.toThrow("Storage offline");
  const retry = await Backup.fromId(ctx, pending.id);
  expect(retry.asPublic().assetId).toBe(assetId);
  await retry.delete();
  expect(await db.select().from(backupsTable)).toHaveLength(0);
  expect(await db.select().from(assets)).toHaveLength(0);
  expect(deleteAsset).toHaveBeenCalledTimes(2);
  expect(deleteAsset).toHaveBeenCalledWith({ assetId, userId: user.id });
});
