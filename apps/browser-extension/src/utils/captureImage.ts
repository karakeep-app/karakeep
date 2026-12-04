import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZNewBookmarkRequest } from "@karakeep/shared/types/bookmarks";

import type { ImageCaptureRequest } from "../background/protocol";
import { uploadAsset } from "./assets";
import { isHttpUrl } from "./url";

export class ImageHostPermissionError extends Error {
  readonly permission: chrome.permissions.Permissions;

  constructor(url: URL) {
    super(`Allow access to ${url.hostname} to download this image.`);
    this.permission = { origins: [`${url.protocol}//${url.hostname}/*`] };
  }
}

export async function captureImage(
  request: ImageCaptureRequest,
): Promise<ZNewBookmarkRequest> {
  const image = await downloadImage(request);
  if (!image.size || !image.type.startsWith("image/")) {
    throw new Error("The selected URL did not return an image.");
  }

  const fileName = isHttpUrl(request.imageUrl)
    ? new URL(request.imageUrl).pathname.split("/").pop() || "image"
    : "image";
  const asset = await uploadAsset(
    new File([image], fileName, { type: image.type }),
  );
  if (!asset.contentType.startsWith("image/")) {
    throw new Error("Karakeep did not recognise the download as an image.");
  }

  return {
    type: BookmarkTypes.ASSET,
    assetType: "image",
    assetId: asset.assetId,
    fileName: asset.fileName,
    sourceUrl: request.sourceUrl,
    title: request.title,
    note: request.note,
    source: "extension",
  };
}

async function downloadImage(request: ImageCaptureRequest): Promise<Blob> {
  const imageUrl = new URL(request.imageUrl);
  const isWebImage = isHttpUrl(request.imageUrl);
  if (!isWebImage && !["blob:", "data:"].includes(imageUrl.protocol)) {
    throw new Error("This image uses an unsupported URL.");
  }

  // Use the clicked frame first for same-origin cookies and page-created URLs.
  // A separate extension request can fetch a public image if the page's
  // request is blocked by CORS or if scripts cannot run in that frame.
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: request.tabId, frameIds: [request.frameId] },
      func: readImageInFrame,
      args: [request.imageUrl],
    });
    if (frame?.result) {
      return await (await fetch(frame.result)).blob();
    }
  } catch {
    // Continue with the extension request below.
  }

  if (imageUrl.protocol === "blob:") {
    throw new Error("Couldn't read the image from this page.");
  }

  let response: Response;
  try {
    response = await fetch(request.imageUrl, {
      credentials: "omit",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    if (isWebImage) {
      const error = new ImageHostPermissionError(imageUrl);
      if (!(await chrome.permissions.contains(error.permission))) {
        throw error;
      }
    }
    throw new Error("Couldn't download the selected image.");
  }
  if (!response.ok) {
    throw new Error(`The image server returned HTTP ${response.status}.`);
  }
  return response.blob();
}

// Scripting results must be serializable. Use a data URL to keep the image
// bytes intact, and cap it before encoding to fit Chromium's message limit.
async function readImageInFrame(url: string): Promise<string | undefined> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    return;
  }
  const blob = await response.blob();
  if (blob.size > 32 * 1024 * 1024 || !blob.type.startsWith("image/")) {
    return;
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
