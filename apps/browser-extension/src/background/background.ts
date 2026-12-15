import {
  BookmarkTypes,
  ZNewBookmarkRequest,
} from "@karakeep/shared/types/bookmarks";

import { clearBadgeStatus, getBadgeStatus } from "../utils/badgeCache";
import {
  getPluginSettings,
  Settings,
  subscribeToSettingsChanges,
} from "../utils/settings";
import { getApiClient, initializeClients } from "../utils/trpc";
import { MessageType } from "../utils/type";
import { isHttpUrl } from "../utils/url";
import {
  FetchResourceRequest,
  FetchResourceResponse,
  NEW_BOOKMARK_REQUEST_KEY_NAME,
} from "./protocol";

const OPEN_KARAKEEP_ID = "open-karakeep";
const ADD_LINK_TO_KARAKEEP_ID = "add-link";
const CLEAR_CURRENT_CACHE_ID = "clear-current-cache";
const CLEAR_ALL_CACHE_ID = "clear-all-cache";
const SEPARATOR_ID = "separator-1";
const VIEW_PAGE_IN_KARAKEEP = "view-page-in-karakeep";

/**
 * Check the current settings state and register or remove context menus accordingly.
 * @param settings The current plugin settings.
 */
async function checkSettingsState(settings: Settings) {
  await initializeClients();
  if (settings?.address && settings?.apiKey) {
    registerContextMenus(settings);
  } else {
    removeContextMenus();
    await clearAllCache();
  }
}

/**
 * Remove context menus from the browser.
 */
function removeContextMenus() {
  try {
    chrome.contextMenus.removeAll();
  } catch (error) {
    console.error("Failed to remove context menus:", error);
  }
}

/**
 * Register context menus in the browser.
 * * A context menu button to open a tab with the currently configured karakeep instance.
 * * * If the "show count badge" setting is enabled, add context menu buttons to clear the cache for the current page or all pages.
 * * A context menu button to add a link to karakeep without loading the page.
 * @param settings The current plugin settings.
 */
function registerContextMenus(settings: Settings) {
  removeContextMenus();
  chrome.contextMenus.create({
    id: OPEN_KARAKEEP_ID,
    title: "Open Karakeep",
    contexts: ["action"],
  });

  chrome.contextMenus.create({
    id: ADD_LINK_TO_KARAKEEP_ID,
    title: "Add to Karakeep",
    contexts: ["link", "page", "selection", "image"],
  });

  if (settings?.showCountBadge) {
    chrome.contextMenus.create({
      id: VIEW_PAGE_IN_KARAKEEP,
      title: "View this page in Karakeep",
      contexts: ["action", "page"],
    });
    if (settings?.useBadgeCache) {
      // Add separator
      chrome.contextMenus.create({
        id: SEPARATOR_ID,
        type: "separator",
        contexts: ["action"],
      });

      chrome.contextMenus.create({
        id: CLEAR_CURRENT_CACHE_ID,
        title: "Clear Current Page Cache",
        contexts: ["action"],
      });

      chrome.contextMenus.create({
        id: CLEAR_ALL_CACHE_ID,
        title: "Clear All Cache",
        contexts: ["action"],
      });
    }
  }
}

/**
 * Handle context menu clicks by opening a new tab with karakeep or adding a link to karakeep.
 * @param info Information about the context menu click event.
 * @param tab The current tab.
 */
async function handleContextMenuClick(
  info: chrome.contextMenus.OnClickData,
  tab?: chrome.tabs.Tab,
) {
  const { menuItemId, selectionText, srcUrl, linkUrl, pageUrl } = info;
  if (menuItemId === OPEN_KARAKEEP_ID) {
    getPluginSettings().then((settings: Settings) => {
      chrome.tabs.create({ url: settings.address, active: true });
    });
  } else if (menuItemId === CLEAR_CURRENT_CACHE_ID) {
    await clearCurrentPageCache();
  } else if (menuItemId === CLEAR_ALL_CACHE_ID) {
    await clearAllCache();
  } else if (menuItemId === ADD_LINK_TO_KARAKEEP_ID) {
    // Only pass the current page title when the URL being saved is the
    // page itself. When saving a link or image, the title would
    // incorrectly be the current page's title instead of the target's.
    const isCurrentPage = !srcUrl && !linkUrl;
    addLinkToKarakeep({
      selectionText,
      srcUrl,
      linkUrl,
      pageUrl,
      title: isCurrentPage ? tab?.title : undefined,
    });

    // NOTE: Firefox only allows opening context menus if it's triggered by a user action.
    // awaiting on any promise before calling this function will lose the "user action" context.
    await chrome.action.openPopup();
  } else if (menuItemId === VIEW_PAGE_IN_KARAKEEP) {
    if (tab) {
      await searchCurrentUrl(tab.url);
    }
  }
}

/**
 * Add a link to karakeep based on the provided information.
 * @param options An object containing information about the link to add.
 */
function addLinkToKarakeep({
  selectionText,
  srcUrl,
  linkUrl,
  pageUrl,
  title,
}: {
  selectionText?: string;
  srcUrl?: string;
  linkUrl?: string;
  pageUrl?: string;
  title?: string;
}) {
  let newBookmark: ZNewBookmarkRequest | null = null;
  if (selectionText) {
    newBookmark = {
      type: BookmarkTypes.TEXT,
      text: selectionText,
      sourceUrl: pageUrl,
      source: "extension",
    };
  } else {
    const finalUrl = srcUrl ?? linkUrl ?? pageUrl;

    if (finalUrl && isHttpUrl(finalUrl)) {
      newBookmark = {
        type: BookmarkTypes.LINK,
        url: finalUrl,
        source: "extension",
        title,
      };
    } else {
      console.warn("Invalid URL, bookmark not created:", finalUrl);
    }
  }
  if (newBookmark) {
    chrome.storage.session.set({
      [NEW_BOOKMARK_REQUEST_KEY_NAME]: newBookmark,
    });
  }
}

/**
 * Search current URL and open appropriate page.
 */
async function searchCurrentUrl(tabUrl?: string) {
  try {
    if (!tabUrl || !isHttpUrl(tabUrl)) {
      console.warn("Invalid URL, cannot search:", tabUrl);
      return;
    }
    console.log("Searching bookmarks for URL:", tabUrl);

    const settings = await getPluginSettings();
    const serverAddress = settings.address;

    const matchedBookmarkId = await getBadgeStatus(tabUrl);
    let targetUrl: string;
    if (matchedBookmarkId) {
      // Found exact match, open bookmark details page
      targetUrl = `${serverAddress}/dashboard/preview/${matchedBookmarkId}`;
      console.log("Opening bookmark details page:", targetUrl);
    } else {
      // No exact match, open search results page
      const searchQuery = encodeURIComponent(`url:${tabUrl}`);
      targetUrl = `${serverAddress}/dashboard/search?q=${searchQuery}`;
      console.log("Opening search results page:", targetUrl);
    }
    await chrome.tabs.create({ url: targetUrl, active: true });
  } catch (error) {
    console.error("Failed to search current URL:", error);
  }
}

/**
 * Clear badge cache for the current active page.
 */
async function clearCurrentPageCache() {
  try {
    // Get the active tab
    const [activeTab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (activeTab.url && activeTab.id) {
      console.log("Clearing cache for current page:", activeTab.url);
      await clearBadgeStatus(activeTab.url);

      // Refresh the badge for the current tab
      await checkAndUpdateIcon(activeTab.id);
    }
  } catch (error) {
    console.error("Failed to clear current page cache:", error);
  }
}

/**
 * Clear all badge cache and refresh badges for all active tabs.
 */
async function clearAllCache() {
  try {
    console.log("Clearing all badge cache");
    await clearBadgeStatus();
  } catch (error) {
    console.error("Failed to clear all cache:", error);
  }
}

getPluginSettings().then(async (settings: Settings) => {
  await checkSettingsState(settings);
});

subscribeToSettingsChanges(async (settings) => {
  await checkSettingsState(settings);
});

// eslint-disable-next-line @typescript-eslint/no-misused-promises -- Manifest V3 allows async functions for all callbacks
chrome.contextMenus.onClicked.addListener(handleContextMenuClick);

/**
 * Handle command events, such as adding a link to karakeep.
 * @param command The command to handle.
 * @param tab The current tab.
 */
function handleCommand(command: string, tab: chrome.tabs.Tab) {
  if (command === ADD_LINK_TO_KARAKEEP_ID) {
    addLinkToKarakeep({
      selectionText: undefined,
      srcUrl: undefined,
      linkUrl: undefined,
      pageUrl: tab?.url,
    });

    // now try to open the popup
    chrome.action.openPopup();
  } else {
    console.warn(`Received unknown command: ${command}`);
  }
}

chrome.commands.onCommand.addListener(handleCommand);

/**
 * Set the badge text and color based on the provided information.
 * @param badgeStatus
 * @param tabId The ID of the tab to update.
 */
export async function setBadge(badgeStatus: string | null, tabId?: number) {
  if (!tabId) return;

  if (badgeStatus) {
    return await Promise.all([
      chrome.action.setBadgeText({ tabId, text: ` ` }),
      chrome.action.setBadgeBackgroundColor({
        tabId,
        color: "#4CAF50",
      }),
    ]);
  } else {
    await chrome.action.setBadgeText({ tabId, text: `` });
  }
}

/**
 * Check and update the badge icon for a given tab ID.
 * @param tabId The ID of the tab to update.
 */
async function checkAndUpdateIcon(tabId: number) {
  const tabInfo = await chrome.tabs.get(tabId);
  const { showCountBadge } = await getPluginSettings();
  const api = await getApiClient();
  if (
    !api ||
    !showCountBadge ||
    !tabInfo.url ||
    !isHttpUrl(tabInfo.url) ||
    tabInfo.status !== "complete"
  ) {
    await chrome.action.setBadgeText({ tabId, text: "" });
    return;
  }
  console.log("Tab activated", tabId, tabInfo);

  try {
    const status = await getBadgeStatus(tabInfo.url);
    await setBadge(status, tabId);
  } catch (error) {
    console.error("Archive check failed:", error);
    await setBadge(null, tabId);
  }
}

chrome.tabs.onActivated.addListener(async (tabActiveInfo) => {
  await checkAndUpdateIcon(tabActiveInfo.tabId);
});

chrome.tabs.onUpdated.addListener(async (tabId) => {
  await checkAndUpdateIcon(tabId);
});

// Listen for REFRESH_BADGE messages from popup and update badge accordingly.
// Fire-and-forget: returning a Promise from an onMessage listener makes
// Firefox treat it as an async response, which would race the FETCH_RESOURCE
// listener below.
chrome.runtime.onMessage.addListener((msg) => {
  void (async () => {
    if (msg && msg.type) {
      if (msg.currentTab && msg.type === MessageType.BOOKMARK_REFRESH_BADGE) {
        console.log(
          "Received REFRESH_BADGE message for tab:",
          msg.currentTab.url,
        );
        if (msg.currentTab.url) {
          await clearBadgeStatus(msg.currentTab.url);
        }
        if (typeof msg.currentTab.id === "number") {
          await checkAndUpdateIcon(msg.currentTab.id);
        }
      }
    }
  })();
});

// Fetch a resource on behalf of the SingleFile content script. Content-script
// requests are subject to the page's CORS policy; the background script can
// fetch cross-origin resources thanks to the host permission. Only this
// extension's content scripts in a tab may request privileged fetches.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab?.id === undefined ||
    message?.type !== MessageType.FETCH_RESOURCE
  ) {
    return;
  }
  handleFetchResourceMessage(message as FetchResourceRequest)
    .then(sendResponse)
    .catch((error) =>
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  // Return true to indicate we'll send a response asynchronously
  return true;
});

function isNonPublicIPv4(first: number, second: number): boolean {
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254)
  );
}

/**
 * Expand an IPv6 literal (without brackets) to its eight 16-bit groups, or
 * return null if it does not parse. URL canonicalisation rewrites embedded
 * IPv4 forms (e.g. ::ffff:127.0.0.1 becomes ::ffff:7f00:1), so groups — not
 * string prefixes — are the reliable unit for range checks.
 */
function ipv6Groups(host: string): number[] | null {
  let literal = host;
  const lastColon = literal.lastIndexOf(":");
  const lastGroup = literal.slice(lastColon + 1);
  if (lastGroup.includes(".")) {
    const octets = lastGroup.split(".").map(Number);
    if (
      octets.length !== 4 ||
      octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)
    ) {
      return null;
    }
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    literal = `${literal.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = literal.split("::");
  if (halves.length > 2) {
    return null;
  }
  const parseHalf = (half: string): number[] | null => {
    if (half === "") {
      return [];
    }
    const groups = half.split(":").map((g) => parseInt(g, 16));
    return groups.every(
      (g, i) => /^[0-9a-f]{1,4}$/i.test(half.split(":")[i]) && g <= 0xffff,
    )
      ? groups
      : null;
  };
  const left = parseHalf(halves[0]);
  const right = halves.length === 2 ? parseHalf(halves[1]) : [];
  if (!left || !right) {
    return null;
  }
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - left.length - right.length;
  if (missing < 1) {
    return null;
  }
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isNonPublicHost(hostname: string): boolean {
  // A trailing dot is the DNS root label: "localhost." resolves to the same
  // host as "localhost", so strip it before suffix checks.
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    return isNonPublicIPv4(Number(ipv4[1]), Number(ipv4[2]));
  }
  if (host.includes(":")) {
    const groups = ipv6Groups(host);
    if (!groups) {
      // Fail closed on any IPv6 literal we cannot expand and classify.
      return true;
    }
    const [g0, g1, g2, g3, g4, g5, g6] = groups;
    // Unspecified, loopback, and deprecated IPv4-compatible forms (::a.b.c.d)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }
    // IPv4-mapped form: classify by the embedded IPv4 address.
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return isNonPublicIPv4(g6 >> 8, g6 & 0xff);
    }
    return (
      (g0 & 0xfe00) === 0xfc00 || // unique local fc00::/7
      (g0 & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (g0 & 0xffc0) === 0xfec0 // deprecated site-local fec0::/10
    );
  }
  return false;
}

// SingleFile's custom-fetch hook only ever sets an Accept header (see
// getContent in single-file-core's core/util.js). Forward nothing else: a
// caller-supplied Authorization/Cookie/etc. must never ride along on this
// privileged background fetch.
const ALLOWED_FETCH_HEADERS = new Set(["accept"]);

function filterFetchHeaders(
  headers?: Record<string, string>,
): Record<string, string> | undefined {
  if (!headers) {
    return undefined;
  }
  const filtered: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lowerName = name.toLowerCase();
    if (ALLOWED_FETCH_HEADERS.has(lowerName) && typeof value === "string") {
      filtered[lowerName] = value;
    }
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

async function handleFetchResourceMessage(
  request: FetchResourceRequest,
): Promise<FetchResourceResponse> {
  try {
    if (!isHttpUrl(request.url)) {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url);
    } catch {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    if (isNonPublicHost(parsedUrl.hostname)) {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    // Follow redirects manually, validating every hop BEFORE issuing its
    // request, so a public URL can never bounce this privileged fetch to a
    // non-public host. Automatic redirect following would only allow
    // post-hoc validation of the final URL, after the intermediate
    // requests had already been made.
    const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
    const MAX_REDIRECTS = 20;
    const headers = filterFetchHeaders(request.headers);
    let currentUrl = parsedUrl;
    for (let hop = 0; ; hop++) {
      if (
        !/^https?:$/i.test(currentUrl.protocol) ||
        isNonPublicHost(currentUrl.hostname)
      ) {
        return { success: false, error: `Unsupported URL: ${request.url}` };
      }
      const response = await fetch(currentUrl.toString(), {
        headers,
        // Never attach cookies: the page-context fetch this replaces sent
        // none cross-origin, and this fallback exists only to bypass CORS.
        credentials: "omit",
        cache: "force-cache",
        redirect: "manual",
      });
      if (response.type === "opaqueredirect") {
        // The platform hides the redirect target (non-service-worker
        // contexts), so it cannot be validated before following it. Fail
        // closed instead of following blindly.
        return {
          success: false,
          error: `Redirect to unverifiable destination: ${currentUrl.toString()}`,
        };
      }
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        if (!location || hop >= MAX_REDIRECTS) {
          return {
            success: false,
            error: `Unsupported redirect from: ${currentUrl.toString()}`,
          };
        }
        try {
          currentUrl = new URL(location, currentUrl);
        } catch {
          return { success: false, error: `Unsupported URL: ${request.url}` };
        }
        continue;
      }
      return {
        success: true,
        status: response.status,
        statusText: response.statusText,
        url: currentUrl.toString(),
        // The body below is decoded/repacked, so stale transfer headers from
        // the wire response would no longer describe it.
        headers: Object.fromEntries(
          Array.from(response.headers.entries()).filter(
            ([name]) =>
              name !== "content-encoding" && name !== "content-length",
          ),
        ),
        body: arrayBufferToBase64(await response.arrayBuffer()),
      };
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
