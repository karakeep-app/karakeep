/**
 * Content script for capturing page content using SingleFile
 */

import { getPageData, init } from "single-file-core/single-file.js";

import type {
  FetchResourceRequest,
  FetchResourceResponse,
} from "../background/protocol";
import { MessageType } from "../utils/type";

declare global {
  interface Window {
    __karakeepSingleFileLoaded__?: boolean;
  }
}

// Re-injecting into a page that already has the script must be a no-op, so
// listeners aren't registered twice.
if (!window.__karakeepSingleFileLoaded__) {
  window.__karakeepSingleFileLoaded__ = true;

  init({ fetch: fetchResource });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "CAPTURE_PAGE") {
      captureCurrentPage({ blockImages: message.blockImages === true })
        .then((html) => sendResponse({ success: true, html }))
        .catch((error) =>
          sendResponse({
            success: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      // Return true to indicate we'll send a response asynchronously
      return true;
    }
  });
}

async function fetchResource(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  try {
    return await globalThis.fetch(url, {
      ...options,
      cache: "force-cache",
      referrerPolicy: "strict-origin-when-cross-origin",
    });
  } catch (error) {
    // The background fallback is a GET-only CORS retry. Never turn an abort,
    // a non-GET request, or a non-network failure into a second fetch.
    const errorName = (error as { name?: unknown } | null)?.name;
    if (
      options.signal?.aborted ||
      errorName === "AbortError" ||
      !(error instanceof TypeError) ||
      (options.method !== undefined &&
        options.method.toUpperCase() !== "GET") ||
      !/^https?:/i.test(url)
    ) {
      throw error;
    }
    return await fetchViaBackground(url, options);
  }
}

async function fetchViaBackground(
  url: string,
  options: RequestInit,
): Promise<Response> {
  const headers = options.headers
    ? Object.fromEntries(new Headers(options.headers).entries())
    : undefined;
  const request: FetchResourceRequest = {
    type: MessageType.FETCH_RESOURCE,
    url,
    headers,
  };
  const reply = (await chrome.runtime.sendMessage(request)) as
    | FetchResourceResponse
    | undefined;
  if (!reply?.success) {
    throw new Error(reply?.error ?? "Failed to fetch resource");
  }
  const status = reply.status ?? 200;
  const body =
    status === 204 || status === 205 || status === 304
      ? null
      : base64ToUint8Array(reply.body ?? "");
  const response = new Response(body, {
    status,
    statusText: reply.statusText,
    headers: reply.headers,
  });
  // Response.url is read-only and empty on constructed responses.
  Object.defineProperty(response, "url", { value: reply.url || url });
  return response;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function captureCurrentPage(opts: {
  blockImages: boolean;
}): Promise<string> {
  const pageData = await getPageData(
    {
      removeHiddenElements: true,
      removeUnusedStyles: true,
      removeUnusedFonts: true,
      compressHTML: true,
      blockScripts: true,
      blockImages: opts.blockImages,
      // When images are blocked, SingleFile wipes `srcset` and skips `src`
      // rewriting. Ask it to stash the originals on `data-sf-original-*` so
      // we can restore them below.
      saveOriginalURLs: opts.blockImages,
      removeFrames: true,
      removeAlternativeFonts: true,
      removeAlternativeMedias: true,
      removeAlternativeImages: true,
      groupDuplicateImages: true,
      maxResourceSizeEnabled: true,
      maxResourceSize: 10,
    },
    {},
    document,
    window,
  );
  return opts.blockImages
    ? restoreOriginalImageUrls(pageData.content)
    : pageData.content;
}

function restoreOriginalImageUrls(html: string): string {
  // Move `data-sf-original-src` / `data-sf-original-srcset` back onto the
  // element as `src` / `srcset` so images load from origin in the viewer.
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const attr of ["src", "srcset"] as const) {
    const dataAttr = `data-sf-original-${attr}`;
    doc.querySelectorAll(`[${dataAttr}]`).forEach((el) => {
      const v = el.getAttribute(dataAttr);
      if (v) el.setAttribute(attr, v);
      el.removeAttribute(dataAttr);
    });
  }
  return "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
}
