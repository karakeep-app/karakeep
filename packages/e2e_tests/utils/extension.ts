import * as fs from "fs";
import * as http from "http";
import type { AddressInfo } from "net";
import * as os from "os";
import * as path from "path";
import type { BrowserContext, Page, Worker } from "playwright/test";
import { chromium } from "playwright/test";
import { inject, it as base } from "vitest";

import { createTestUser } from "./api";
import { getTrpcClient } from "./trpc";

export interface ExtensionSettings {
  apiKey: string;
  apiKeyId?: string;
  address: string;
  theme: "light" | "dark" | "system";
  showCountBadge: boolean;
  useBadgeCache: boolean;
  badgeCacheExpireMs: number;
  customHeaders: Record<string, string>;
  useSingleFile: boolean;
  singleFileIncludeImages: boolean;
  autoSave: boolean;
}

interface ChromeLike {
  tabs: {
    create: (opts: {
      url: string;
      active: boolean;
    }) => Promise<{ id?: number }>;
    query: (
      opts: Record<string, unknown>,
    ) => Promise<{ id?: number; url?: string }[]>;
  };
  storage: {
    sync: {
      get: (key: string) => Promise<Record<string, unknown>>;
      set: (items: Record<string, unknown>) => Promise<void>;
    };
  };
  action: {
    getBadgeText: (details: { tabId?: number }) => Promise<string>;
  };
}

interface ServedRoute {
  body: string | Buffer;
  contentType: string;
}

export interface ExtensionHarness {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  serverUrl: string;
  siteUrl: string;
  /** Registers a route on the local test site and returns its full URL. */
  serve: (
    routePath: string,
    body: string | Buffer,
    contentType?: string,
  ) => string;
  /** Opens a route inside the extension UI in a regular foreground tab. */
  openPage: (route?: string) => Promise<Page>;
  /** Opens a page on the local test site and brings it to the front. */
  openSitePage: (routePath: string) => Promise<Page>;
  /**
   * Opens the extension popup for `targetPage` as an inactive tab so that
   * `chrome.tabs.query({ active: true, lastFocusedWindow: true })` returns
   * `targetPage`, matching a real toolbar popup.
   */
  openPopupFor: (targetPage: Page) => Promise<Page>;
  /** Writes extension settings into `chrome.storage.sync`. */
  configure: (overrides: Partial<ExtensionSettings>) => Promise<void>;
  /** Reads the stored extension settings from `chrome.storage.sync`. */
  getSettings: () => Promise<Partial<ExtensionSettings> | undefined>;
  /** Returns the current toolbar badge text for the tab at `tabUrl`. */
  getBadgeText: (tabUrl: string) => Promise<string>;
  close: () => Promise<void>;
}

const DEFAULT_SETTINGS: Omit<ExtensionSettings, "address"> = {
  apiKey: "",
  theme: "system",
  showCountBadge: false,
  useBadgeCache: true,
  badgeCacheExpireMs: 60 * 60 * 1000,
  customHeaders: {},
  useSingleFile: false,
  singleFileIncludeImages: true,
  autoSave: true,
};

async function createExtensionHarness(
  extensionDir: string,
): Promise<ExtensionHarness> {
  const serverUrl = `http://localhost:${inject("karakeepPort")}`;
  const routes = new Map<string, ServedRoute>();

  const siteServer = http.createServer((req, res) => {
    const reqPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const route = routes.get(reqPath);
    if (!route) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    res.setHeader("Content-Type", route.contentType);
    res.end(route.body);
  });
  await new Promise<void>((resolve) =>
    siteServer.listen(0, "127.0.0.1", resolve),
  );
  const sitePort = (siteServer.address() as AddressInfo).port;
  const siteUrl = `http://127.0.0.1:${sitePort}`;

  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "karakeep-ext-profile-"),
  );

  let context: BrowserContext | undefined;
  const cleanup = async () => {
    try {
      await context?.close();
    } finally {
      await new Promise<void>((resolve) => siteServer.close(() => resolve()));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  };

  let serviceWorker: Worker;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      locale: "en-US",
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
      ],
    });
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent("serviceworker");
    }
    serviceWorker = sw;
  } catch (error) {
    await cleanup();
    throw error;
  }
  const extensionId = new URL(serviceWorker.url()).host;

  const extensionUrl = (route = "/") =>
    `chrome-extension://${extensionId}/index.html#${route.startsWith("/") ? route : `/${route}`}`;

  return {
    context,
    serviceWorker,
    extensionId,
    serverUrl,
    siteUrl,

    serve(routePath, body, contentType = "text/html; charset=utf-8") {
      const normalized = routePath.startsWith("/")
        ? routePath
        : `/${routePath}`;
      routes.set(normalized, { body, contentType });
      return `${siteUrl}${normalized}`;
    },

    async openPage(route = "/") {
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(extensionUrl(route));
      return page;
    },

    async openSitePage(routePath) {
      const url = routePath.startsWith("http")
        ? routePath
        : `${siteUrl}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(url);
      await page.bringToFront();
      return page;
    },

    async openPopupFor(targetPage) {
      await targetPage.bringToFront();
      const popupPromise = context.waitForEvent("page");
      await serviceWorker.evaluate(async (url: string) => {
        const chromeApi = (globalThis as unknown as { chrome: ChromeLike })
          .chrome;
        await chromeApi.tabs.create({ url, active: false });
      }, extensionUrl("/"));
      const popup = await popupPromise;
      popup.setDefaultTimeout(10000);
      await popup.waitForLoadState();
      return popup;
    },

    async configure(overrides) {
      const settings: ExtensionSettings = {
        ...DEFAULT_SETTINGS,
        address: serverUrl,
        ...overrides,
      };
      await serviceWorker.evaluate(async (next: ExtensionSettings) => {
        const chromeApi = (globalThis as unknown as { chrome: ChromeLike })
          .chrome;
        await chromeApi.storage.sync.set({ settings: next });
      }, settings);
    },

    async getSettings() {
      return serviceWorker.evaluate(async () => {
        const chromeApi = (globalThis as unknown as { chrome: ChromeLike })
          .chrome;
        const result = await chromeApi.storage.sync.get("settings");
        return result.settings as Partial<ExtensionSettings> | undefined;
      });
    },

    async getBadgeText(tabUrl) {
      return serviceWorker.evaluate(async (targetUrl: string) => {
        const chromeApi = (globalThis as unknown as { chrome: ChromeLike })
          .chrome;
        const tabs = await chromeApi.tabs.query({});
        const match = tabs.find((t) => t.url === targetUrl);
        if (!match?.id) {
          throw new Error(`No tab found with URL ${targetUrl}`);
        }
        return chromeApi.action.getBadgeText({ tabId: match.id });
      }, tabUrl);
    },

    close: cleanup,
  };
}

export const it = base.extend<{
  extension: ExtensionHarness;
  extensionWithHostPermission: ExtensionHarness;
}>({
  // Vitest requires destructuring, even when no other fixtures are needed.
  // oxlint-disable-next-line no-empty-pattern
  extension: async ({}, use) => {
    const harness = await createExtensionHarness(inject("extensionDir"));
    try {
      await use(harness);
    } finally {
      await harness.close();
    }
  },
  // oxlint-disable-next-line no-empty-pattern
  extensionWithHostPermission: async ({}, use) => {
    const harness = await createExtensionHarness(
      inject("extensionWithHostPermDir"),
    );
    try {
      await use(harness);
    } finally {
      await harness.close();
    }
  },
});

export async function createExtensionTestUser() {
  const apiKey = await createTestUser();
  const trpc = getTrpcClient(apiKey);
  const { email } = await trpc.users.whoami.query();
  if (!email) {
    throw new Error("The test user must have an email address");
  }
  return { apiKey, trpc, email };
}
