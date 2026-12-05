import { z } from "zod";

import {
  MAX_BOOKMARK_TITLE_LENGTH,
  ZNewBookmarkRequest,
} from "@karakeep/shared/types/bookmarks";

export const NEW_BOOKMARK_REQUEST_KEY_NAME = "karakeep-new-bookmark";
export const IMAGE_CAPTURE_REQUEST_KEY_PREFIX = "karakeep-image-capture-";
export const SAVE_IMAGE_WITH_PAGE_DETAILS_TITLE = "Save image + page info";

export const zImageCaptureRequest = z.object({
  type: z.literal("imageCapture"),
  imageUrl: z.string(),
  sourceUrl: z.string(),
  tabId: z.number(),
  frameId: z.number(),
  title: z.string().max(MAX_BOOKMARK_TITLE_LENGTH).optional(),
  note: z.string().optional(),
});

export type ImageCaptureRequest = z.infer<typeof zImageCaptureRequest>;

export type PendingBookmarkRequest = ZNewBookmarkRequest | ImageCaptureRequest;
