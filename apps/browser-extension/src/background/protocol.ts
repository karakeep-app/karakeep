import { z } from "zod";

import {
  MAX_BOOKMARK_TITLE_LENGTH,
  zNewBookmarkRequestSchema,
} from "@karakeep/shared/types/bookmarks";

export const NEW_BOOKMARK_REQUEST_KEY_NAME = "karakeep-new-bookmark";
export const SAVE_IMAGE_WITH_PAGE_DETAILS_TITLE = "Save image + page info";

const zImageCaptureRequest = z.object({
  type: z.literal("imageCapture"),
  imageUrl: z.string(),
  sourceUrl: z.string(),
  tabId: z.number(),
  frameId: z.number(),
  title: z.string().max(MAX_BOOKMARK_TITLE_LENGTH).optional(),
  note: z.string().optional(),
});

export type ImageCaptureRequest = z.infer<typeof zImageCaptureRequest>;

export const zPendingBookmarkRequest = z.union([
  zNewBookmarkRequestSchema,
  zImageCaptureRequest,
]);

export type PendingBookmarkRequest = z.infer<typeof zPendingBookmarkRequest>;
