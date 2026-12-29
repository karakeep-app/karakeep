import type { ImagePickerAsset } from "expo-image-picker";
import ReactNativeBlobUtil from "react-native-blob-util";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import {
  zUploadErrorSchema,
  zUploadResponseSchema,
} from "@karakeep/shared/types/uploads";

import { i18n } from "./i18n";
import type { Settings } from "./settings";
import { buildApiHeaders } from "./utils";

// Not every failure has an `{ error }` body: unhandled server errors are plain
// text, and auth/validation/rate-limit failures use other shapes.
function getUploadErrorMessage(status: number, body: string): string {
  try {
    const parsed = zUploadErrorSchema.safeParse(JSON.parse(body));
    if (parsed.success) {
      return parsed.data.error;
    }
  } catch {
    // Not JSON
  }
  return `Upload failed (HTTP ${status})`;
}

export interface UploadFile {
  type: string;
  name: string;
  uri: string;
  /** Called once the upload finishes or fails. */
  cleanUp?: () => void;
}

/**
 * The picker can re-encode a HEIC original to JPEG while still describing it by
 * the original's name and type, so trust the extension of the file it produced.
 */
export function getUploadableImageFile(asset: ImagePickerAsset): UploadFile {
  const extension = asset.uri.split(".").pop()?.toLowerCase();
  const type =
    extension === "jpg" || extension === "jpeg"
      ? "image/jpeg"
      : extension === "png"
        ? "image/png"
        : (asset.mimeType ?? "image/jpeg");
  const baseName = (asset.fileName ?? "photo").replace(/\.[^.]+$/, "");
  return { type, name: `${baseName}.${type.split("/")[1]}`, uri: asset.uri };
}

/** Uploads a file without attaching it to anything. */
export async function uploadAssetFile(settings: Settings, file: UploadFile) {
  // There's a bug in the native FormData implementation (https://github.com/facebook/react-native/issues/44737)
  // that will only get fixed in react native 0.77. Using the BlobUtil implementation for now.
  const resp = await ReactNativeBlobUtil.fetch(
    "POST",
    `${settings.address}/api/assets`,
    {
      ...buildApiHeaders(settings.apiKey, settings.customHeaders),
      "Content-Type": "multipart/form-data",
    },
    [
      {
        name: "file",
        // The name goes into a quoted header as is.
        filename: file.name.replaceAll('"', "%22"),
        type: file.type,
        data: ReactNativeBlobUtil.wrap(file.uri.replace("file://", "")),
      },
    ],
  )
    .catch(() => {
      throw new Error(i18n.t("attachments.upload_interrupted"));
    })
    .finally(() => file.cleanUp?.());
  const status = resp.info().status;
  const body: string = await resp.text();
  if (status < 200 || status >= 300) {
    throw new Error(getUploadErrorMessage(status, body));
  }
  try {
    return zUploadResponseSchema.parse(JSON.parse(body));
  } catch {
    // e.g. a proxy or captive portal answering with an HTML page
    throw new Error(`Unexpected server response (HTTP ${status})`);
  }
}

/** Uploads a file and saves it as a bookmark. */
export function useUploadAsset(
  settings: Settings,
  options: {
    onSuccess?: (bookmark: ZBookmark & { alreadyExists: boolean }) => void;
    onError?: (e: string) => void;
  } = {},
) {
  const api = useTRPC();
  const queryClient = useQueryClient();

  const { mutateAsync: createBookmark } = useMutation(
    api.bookmarks.createBookmark.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(api.bookmarks.getBookmarks.pathFilter());
      },
    }),
  );

  const {
    mutate: uploadAsset,
    mutateAsync: uploadAssetAsync,
    isPending,
  } = useMutation({
    mutationFn: async (file: UploadFile) => {
      const { assetId, contentType } = await uploadAssetFile(settings, file);
      const isPdf = contentType === "application/pdf";
      return await createBookmark({
        type: BookmarkTypes.ASSET,
        assetId,
        assetType: isPdf ? "pdf" : "image",
        // Without a name, it's titled "Photo".
        fileName: isPdf ? file.name : undefined,
        source: "mobile",
      });
    },
    onSuccess: (bookmark) => options.onSuccess?.(bookmark),
    onError: (e) => options.onError?.(e.message),
  });

  return { uploadAsset, uploadAssetAsync, isPending };
}
