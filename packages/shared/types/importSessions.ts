import { z } from "zod";

export const DEFAULT_NUM_IMPORT_SESSION_RESULTS_PER_PAGE = 50;
export const MAX_NUM_IMPORT_SESSION_RESULTS_PER_PAGE = 100;

export const zImportSessionStatusSchema = z.enum([
  "staging",
  "pending",
  "running",
  "paused",
  "completed",
  "failed",
  "archived",
]);
export type ZImportSessionStatus = z.infer<typeof zImportSessionStatusSchema>;

export const zImportSessionSchema = z.object({
  id: z.string(),
  name: z.string(),
  userId: z.string(),
  message: z.string().nullable(),
  rootListId: z.string().nullable(),
  status: zImportSessionStatusSchema,
  createdAt: z.date(),
  modifiedAt: z.date().nullable(),
});
export type ZImportSession = z.infer<typeof zImportSessionSchema>;

export const zImportSessionWithStatsSchema = zImportSessionSchema.extend({
  totalBookmarks: z.number(),
  completedBookmarks: z.number(),
  failedBookmarks: z.number(),
  pendingBookmarks: z.number(),
  processingBookmarks: z.number(),
});
export type ZImportSessionWithStats = z.infer<
  typeof zImportSessionWithStatsSchema
>;

export const zCreateImportSessionRequestSchema = z.object({
  name: z.string().min(1).max(255),
  rootListId: z.string().optional(),
});

export const zGetImportSessionStatsRequestSchema = z.object({
  importSessionId: z.string(),
});

export const zListImportSessionsRequestSchema = z.object({});

export const zListImportSessionsResponseSchema = z.object({
  sessions: z.array(zImportSessionWithStatsSchema),
});

export const zDeleteImportSessionRequestSchema = z.object({
  importSessionId: z.string(),
});
