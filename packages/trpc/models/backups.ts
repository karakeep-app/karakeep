import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod";

import { assets, backupsTable } from "@karakeep/db/schema";
import { BackupQueue, deleteAsset } from "@karakeep/shared-server";
import { zBackupSchema } from "@karakeep/shared/types/backups";

import { AuthedContext } from "..";

export class Backup {
  private constructor(
    private ctx: AuthedContext,
    private backup: z.infer<typeof zBackupSchema>,
  ) {}

  static async fromId(ctx: AuthedContext, backupId: string): Promise<Backup> {
    const backup = await ctx.db.query.backupsTable.findFirst({
      where: and(
        eq(backupsTable.id, backupId),
        eq(backupsTable.userId, ctx.user.id),
      ),
    });

    if (!backup) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Backup not found",
      });
    }

    return new Backup(ctx, backup);
  }

  private static fromData(
    ctx: AuthedContext,
    backup: z.infer<typeof zBackupSchema>,
  ): Backup {
    return new Backup(ctx, backup);
  }

  static async getAll(ctx: AuthedContext): Promise<Backup[]> {
    const backups = await ctx.db.query.backupsTable.findMany({
      where: eq(backupsTable.userId, ctx.user.id),
      orderBy: [desc(backupsTable.createdAt)],
    });

    return backups.map((b) => new Backup(ctx, b));
  }

  static async create(ctx: AuthedContext): Promise<Backup> {
    const [backup] = await ctx.db
      .insert(backupsTable)
      .values({
        userId: ctx.user.id,
        size: 0,
        bookmarkCount: 0,
        status: "pending",
      })
      .returning();
    return new Backup(ctx, backup!);
  }

  async triggerBackgroundJob({
    delayMs,
    idempotencyKey,
  }: { delayMs?: number; idempotencyKey?: string } = {}): Promise<void> {
    await BackupQueue.enqueue(
      {
        userId: this.ctx.user.id,
        backupId: this.backup.id,
      },
      {
        delayMs,
        idempotencyKey,
      },
    );
  }

  /**
   * Generic update method for backup records
   */
  async update(
    data: Partial<{
      size: number;
      bookmarkCount: number;
      status: "pending" | "success" | "failure";
      assetId: string | null;
      errorMessage: string | null;
    }>,
  ): Promise<void> {
    await this.ctx.db
      .update(backupsTable)
      .set(data)
      .where(
        and(
          eq(backupsTable.id, this.backup.id),
          eq(backupsTable.userId, this.ctx.user.id),
        ),
      );

    // Update local state
    this.backup = { ...this.backup, ...data };
  }

  async delete(): Promise<void> {
    const { db, user } = this.ctx;
    let assetId = this.backup.assetId;
    if (!assetId) {
      // Only delete a pending row if the worker hasn't attached a ZIP since
      // we loaded it. Otherwise the completed backup needs normal cleanup.
      const where = and(
        eq(backupsTable.id, this.id),
        eq(backupsTable.userId, user.id),
      );
      const deleted = db
        .delete(backupsTable)
        .where(and(where, isNull(backupsTable.assetId)))
        .run();
      if (deleted.changes) return;

      const current = await db.query.backupsTable.findFirst({
        where,
        columns: { assetId: true },
      });
      if (!current?.assetId) return;
      assetId = current.assetId;
    }

    // Keep the backup retryable if storage fails. Deleting the asset row
    // cascades to the backup that references it.
    await deleteAsset({ userId: user.id, assetId });
    await db
      .delete(assets)
      .where(and(eq(assets.id, assetId), eq(assets.userId, user.id)));
  }

  /**
   * Finds backups older than the retention period
   */
  static async findOldBackups(
    ctx: AuthedContext,
    retentionDays: number,
  ): Promise<Backup[]> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    const oldBackups = await ctx.db.query.backupsTable.findMany({
      where: and(
        eq(backupsTable.userId, ctx.user.id),
        lt(backupsTable.createdAt, cutoffDate),
      ),
    });

    return oldBackups.map((backup) => Backup.fromData(ctx, backup));
  }

  asPublic(): z.infer<typeof zBackupSchema> {
    return this.backup;
  }

  get id() {
    return this.backup.id;
  }

  get assetId() {
    return this.backup.assetId;
  }
}
