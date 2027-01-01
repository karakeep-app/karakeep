import { z } from "zod";

import {
  containsUnsafeUserNameMarkup,
  normalizeUserNameInput,
} from "../utils/userName";
import { zBookmarkSourceSchema } from "./bookmarks";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 100;

export const zTagStyleSchema = z.enum([
  "lowercase-hyphens",
  "lowercase-spaces",
  "lowercase-underscores",
  "titlecase-spaces",
  "titlecase-hyphens",
  "camelCase",
  "as-generated",
]);
export type ZTagStyle = z.infer<typeof zTagStyleSchema>;

export const zUserNameSchema = z
  .string()
  .refine((value) => !containsUnsafeUserNameMarkup(value), {
    message: "Name contains invalid characters",
  })
  .transform(normalizeUserNameInput)
  .pipe(z.string().min(1, { message: "Name can't be empty" }));

export const zUpdateUserProfileSchema = z.object({
  name: zUserNameSchema,
});

export const zSignUpSchema = z
  .object({
    name: zUserNameSchema,
    email: z.string().email(),
    password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
    confirmPassword: z.string(),
    turnstileToken: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

export const zResetPasswordSchema = z.object({
  token: z.string(),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export const zChangePasswordSchema = z
  .object({
    currentPassword: z.string(),
    newPassword: z.string().min(8).max(PASSWORD_MAX_LENGTH),
    newPasswordConfirm: z.string(),
  })
  .refine((data) => data.newPassword === data.newPasswordConfirm, {
    message: "Passwords don't match",
    path: ["newPasswordConfirm"],
  });

export const zWhoAmIResponseSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  email: z.string().nullish(),
  image: z.string().nullish(),
  localUser: z.boolean(),
});

export const zUserBookmarkCountsResponseSchema = z.object({
  numBookmarks: z.number(),
  numFavorites: z.number(),
  numArchived: z.number(),
});

export const zUserStatsResponseSchema = z.object({
  numBookmarks: z.number(),
  numFavorites: z.number(),
  numArchived: z.number(),
  numTags: z.number(),
  numLists: z.number(),
  numHighlights: z.number(),
  bookmarksByType: z.object({
    link: z.number(),
    text: z.number(),
    asset: z.number(),
  }),
  topDomains: z
    .array(
      z.object({
        domain: z.string(),
        count: z.number(),
      }),
    )
    .max(10),
  totalAssetSize: z.number(),
  assetsByType: z.array(
    z.object({
      type: z.string(),
      count: z.number(),
      totalSize: z.number(),
    }),
  ),
  bookmarkingActivity: z.object({
    thisWeek: z.number(),
    thisMonth: z.number(),
    thisYear: z.number(),
    byHour: z.array(
      z.object({
        hour: z.number(),
        count: z.number(),
      }),
    ),
    byDayOfWeek: z.array(
      z.object({
        day: z.number(),
        count: z.number(),
      }),
    ),
  }),
  tagUsage: z
    .array(
      z.object({
        name: z.string(),
        count: z.number(),
      }),
    )
    .max(10),
  bookmarksBySource: z.array(
    z.object({
      source: zBookmarkSourceSchema.nullable(),
      count: z.number(),
    }),
  ),
});

export const zWrappedStatsResponseSchema = z.object({
  year: z.number(),
  totalBookmarks: z.number(),
  totalFavorites: z.number(),
  totalArchived: z.number(),
  totalHighlights: z.number(),
  totalTags: z.number(),
  totalLists: z.number(),

  firstBookmark: z
    .object({
      id: z.string(),
      title: z.string().nullable(),
      createdAt: z.date(),
      type: z.enum(["link", "text", "asset"]),
    })
    .nullable(),

  mostActiveDay: z
    .object({
      date: z.string(),
      count: z.number(),
    })
    .nullable(),

  topDomains: z
    .array(
      z.object({
        domain: z.string(),
        count: z.number(),
      }),
    )
    .max(5),

  topTags: z
    .array(
      z.object({
        name: z.string(),
        count: z.number(),
      }),
    )
    .max(5),

  bookmarksByType: z.object({
    link: z.number(),
    text: z.number(),
    asset: z.number(),
  }),

  bookmarksBySource: z.array(
    z.object({
      source: zBookmarkSourceSchema.nullable(),
      count: z.number(),
    }),
  ),

  monthlyActivity: z.array(
    z.object({
      month: z.number(),
      count: z.number(),
    }),
  ),

  peakHour: z.number(),
  peakDayOfWeek: z.number(),

  // Saves per hour of the day (0-23), in the user's timezone.
  hourlyActivity: z.array(z.number()).length(24),
  // Only the days with at least one save, as YYYY-MM-DD in the user's timezone.
  dailyActivity: z.array(
    z.object({
      date: z.string(),
      count: z.number(),
    }),
  ),
  activeDays: z.number(),
  longestStreak: z.number(),
});

export const zReaderFontFamilySchema = z.enum(["serif", "sans", "mono"]);
export type ZReaderFontFamily = z.infer<typeof zReaderFontFamilySchema>;

const listOrderId = z.string().min(1).max(128);
export const zSidebarListOrderSchema = z.object({
  mode: z.enum(["asc", "desc", "count", "custom"]),
  // Each parent has its own order, with separate owned and shared roots.
  groups: z.record(listOrderId, z.array(listOrderId)),
});
export type ZSidebarListOrder = z.infer<typeof zSidebarListOrderSchema>;

export const zUserSettingsSchema = z.object({
  bookmarkClickAction: z.enum([
    "open_original_link",
    "expand_bookmark_preview",
  ]),
  archiveDisplayBehaviour: z.enum(["show", "hide"]),
  sidebarListOrder: zSidebarListOrderSchema.nullish(),
  timezone: z.string(),
  backupsEnabled: z.boolean(),
  backupsFrequency: z.enum(["daily", "weekly"]),
  backupsRetentionDays: z.number().int().min(1).max(365),
  // Reader settings (nullable = opt-in, null means use client default)
  readerFontSize: z.number().int().min(12).max(24).nullable(),
  readerLineHeight: z.number().min(1.2).max(2.5).nullable(),
  readerFontFamily: zReaderFontFamilySchema.nullable(),
  // AI settings (nullable = opt-in, null means use server default)
  autoTaggingEnabled: z.boolean().nullable(),
  autoSummarizationEnabled: z.boolean().nullable(),
  tagStyle: zTagStyleSchema,
  curatedTagIds: z.array(z.string()).nullable(),
  inferredTagLang: z.string().nullable(),
});

export type ZUserSettings = z.infer<typeof zUserSettingsSchema>;

export const zUpdateUserSettingsSchema = zUserSettingsSchema.partial().pick({
  bookmarkClickAction: true,
  archiveDisplayBehaviour: true,
  sidebarListOrder: true,
  timezone: true,
  backupsEnabled: true,
  backupsFrequency: true,
  backupsRetentionDays: true,
  readerFontSize: true,
  readerLineHeight: true,
  readerFontFamily: true,
  autoTaggingEnabled: true,
  autoSummarizationEnabled: true,
  tagStyle: true,
  curatedTagIds: true,
  inferredTagLang: true,
});

export const zUpdateBackupSettingsSchema = zUpdateUserSettingsSchema.pick({
  backupsEnabled: true,
  backupsFrequency: true,
  backupsRetentionDays: true,
});
