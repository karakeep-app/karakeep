// DuckDuckGo's consent rules run in a separate JavaScript world in each frame.
// Autoconsent's eval rules run in the page's main world for access to CMP APIs.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  ConsentState,
  EvalMessage,
  EvalResponseMessage,
} from "@duckduckgo/autoconsent";
import type { CDPSession, Frame, Page } from "patchright";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

const WORLD_NAME = "karakeep-autoconsent";
// Chrome can reuse a numeric execution context ID after a process swap. Only
// invoke the initializer registered in our world, even if the ID is stale.
const START_KEY = randomUUID();
const AUTOCONSENT_WAIT_MS = 3000;
const DISMISS_SETTLE_MS = 500;

const OPTING_OUT_STATES = ["cmpDetected", "openPopupDetected", "runningOptOut"];
const OPTED_OUT_STATES = ["done", "optOutSucceeded"];
const PENDING_STATES = [
  "loading",
  "initialized",
  "waitingForInitResponse",
  "started",
  ...OPTING_OUT_STATES,
];

type Autoconsent = typeof import("@duckduckgo/autoconsent");

export interface AutoconsentState {
  lifecycle: ConsentState["lifecycle"];
}

interface ConsentBundle {
  script: string;
  snippets: Autoconsent["evalSnippets"];
}

const AUTOCONSENT_IDLE_EVICT_MS = 5 * 60 * 1000;

let bundle: ConsentBundle | undefined;
let loadAttempted = false;
let idleEvictTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleAutoconsentIdleEvict(): void {
  if (idleEvictTimer) {
    clearTimeout(idleEvictTimer);
  }
  idleEvictTimer = setTimeout(() => {
    bundle = undefined;
    loadAttempted = false;
    idleEvictTimer = undefined;
  }, AUTOCONSENT_IDLE_EVICT_MS);
  idleEvictTimer.unref();
}

export function loadAutoconsent(): void {
  if (loadAttempted || !serverConfig.crawler.enableAutoconsent) {
    return;
  }
  loadAttempted = true;
  try {
    const require = createRequire(import.meta.url);
    const { evalSnippets } = require("@duckduckgo/autoconsent") as Autoconsent;
    const source = readFileSync(
      require.resolve("@duckduckgo/autoconsent"),
      "utf8",
    );
    const rules = readFileSync(
      require.resolve("@duckduckgo/autoconsent/rules/compact-rules.json"),
      "utf8",
    );
    // Load the public CommonJS entry in a local scope. The standalone build
    // assumes the main world and publishes its instance and receiver on window.
    const script = `globalThis["${START_KEY}"] = () => {
      if (typeof globalThis.nextConsentUpdate === "function") return;
      const module = {};
      ${source}
      const compactRules = module.exports.filterCompactRules(${rules}, {
        url: location.href, mainFrame: window === window.top,
      });
      globalThis.nextConsentUpdate = (${startConsent})(module.exports.default, compactRules);
      return document;
    };`;
    bundle = { script, snippets: evalSnippets };
    logger.info("[crawler] Loaded autoconsent CMP opt-out rules.");
  } catch (e) {
    logger.error(
      `[crawler] Failed to load autoconsent. CMP auto-opt-out disabled: ${e}`,
    );
  }
}

// Runs in Chrome's isolated world. Deliver evalResp messages and wait for the
// next lifecycle report or batch of requests without polling the renderer.
function startConsent(
  AutoConsent: Autoconsent["default"],
  compact: ReturnType<Autoconsent["filterCompactRules"]>,
) {
  const requests: ConsentUpdate["requests"] = [];
  let changed = Promise.withResolvers<void>();
  const consent = new AutoConsent(async (message) => {
    if (message.type === "eval") {
      requests.push({ id: message.id, snippetId: message.snippetId });
    }
    if (message.type === "eval" || message.type === "report") {
      changed.resolve();
    }
  });
  consent.initialize(
    {
      isMainWorld: false,
      enableHeuristicDetection: true,
      heuristicMode: "tier2",
    },
    { autoconsent: [], compact },
  );
  return async (replies: EvalResponseMessage[]): Promise<ConsentUpdate> => {
    for (const reply of replies) {
      await consent.receiveMessageCallback(reply);
    }
    await changed.promise;
    changed = Promise.withResolvers<void>();
    return {
      lifecycle: consent.state.lifecycle,
      requests: requests.splice(0),
    };
  };
}

interface ConsentUpdate {
  lifecycle: ConsentState["lifecycle"];
  requests: Pick<EvalMessage, "id" | "snippetId">[];
}

async function runAutoconsent(
  session: CDPSession,
  frameId: string,
  { snippets }: ConsentBundle,
  state?: AutoconsentState,
) {
  // A named CDP world works both locally and on stock Playwright servers,
  // which don't implement Patchright's isolatedContext option.
  const { executionContextId } = await session.send(
    "Page.createIsolatedWorld",
    {
      frameId,
      worldName: WORLD_NAME,
    },
  );
  const { result, exceptionDetails } = await session.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression: `globalThis["${START_KEY}"]?.()`,
  });
  if (exceptionDetails) {
    throw new Error(
      exceptionDetails.exception?.description ?? exceptionDetails.text,
    );
  }
  // The initial frame tree can overlap with a navigation event.
  if (!result.objectId) {
    return;
  }

  // Resolve the same document in its main world. Using its object handle
  // keeps calls in the requesting frame and invalidates them on navigation.
  const { node } = await session.send("DOM.describeNode", {
    objectId: result.objectId,
  });
  const { object } = await session.send("DOM.resolveNode", {
    backendNodeId: node.backendNodeId,
  });
  if (!object.objectId) {
    return;
  }
  const objectId = object.objectId;
  let replies: EvalResponseMessage[] = [];
  while (true) {
    const response = await session.send("Runtime.callFunctionOn", {
      objectId: result.objectId,
      functionDeclaration:
        "function(replies) { return globalThis.nextConsentUpdate(replies); }",
      arguments: [{ value: replies }],
      awaitPromise: true,
      returnByValue: true,
    });
    const update = response.result.value as ConsentUpdate | undefined;
    if (!update) {
      return;
    }
    if (state) {
      state.lifecycle = update.lifecycle;
    }
    if (!PENDING_STATES.includes(update.lifecycle)) {
      return;
    }
    // Never execute message.code. Only run library-supplied snippets and
    // return a boolean, as in autoconsent's main-world mode.
    replies = await Promise.all(
      update.requests.map(async ({ id, snippetId }) => {
        let result = false;
        if (snippetId && Object.hasOwn(snippets, snippetId)) {
          const response = await session.send("Runtime.callFunctionOn", {
            objectId,
            functionDeclaration: `function() { return !!(${snippets[snippetId]})(); }`,
            returnByValue: true,
          });
          result = response.result.value === true;
        }
        return { type: "evalResp" as const, id, result };
      }),
    );
  }
}

// Install after the redirect guard and request router, before navigation.
export async function installAutoconsent(
  page: Page,
  session: CDPSession | undefined,
  jobId: string,
): Promise<AutoconsentState | undefined> {
  if (!session) {
    return;
  }
  loadAutoconsent();
  const loaded = bundle;
  if (!loaded) {
    return;
  }
  scheduleAutoconsentIdleEvict();
  const state: AutoconsentState = { lifecycle: "loading" };
  const stopped = (error: unknown) => {
    if (!page.isClosed()) {
      logger.debug(`[Crawler][${jobId}] Autoconsent stopped: ${error}`);
    }
  };
  // A CDP target covers its own document and all in-process descendants.
  // Page.frameNavigated only fires for new documents, unlike framenavigated.
  const watch = async (target: CDPSession) => {
    await target.send("Page.enable");
    await target.send("Page.addScriptToEvaluateOnNewDocument", {
      worldName: WORLD_NAME,
      source: loaded.script,
      runImmediately: true,
    });
    target.on("Page.frameNavigated", ({ frame }) => {
      const main = target === session && !frame.parentId;
      if (main) {
        state.lifecycle = "loading";
      }
      void runAutoconsent(
        target,
        frame.id,
        loaded,
        main ? state : undefined,
      ).catch(stopped);
    });
  };
  try {
    await watch(session);
  } catch (error) {
    logger.warn(`[Crawler][${jobId}] Failed to install autoconsent: ${error}`);
    return;
  }

  // Only out-of-process frames have a separate session. They have already
  // navigated by the time we attach, so process their current documents too.
  const attached = new WeakMap<Frame, CDPSession>();
  const attachFrame = async (frame: Frame) => {
    if (frame === page.mainFrame() || attached.has(frame)) {
      return;
    }
    const child = await page
      .context()
      .newCDPSession(frame)
      .catch(() => undefined);
    if (!child) {
      return;
    }
    if (attached.has(frame)) {
      await child.detach().catch(() => undefined);
      return;
    }
    attached.set(frame, child);
    child.once("close", () => {
      if (attached.get(frame) !== child) {
        return;
      }
      attached.delete(frame);
      // The replacement target can navigate before the old session closes.
      if (!frame.isDetached() && !page.isClosed()) {
        void attachFrame(frame);
      }
    });
    try {
      await watch(child);
      const { frameTree } = await child.send("Page.getFrameTree");
      const frames = [frameTree];
      for (const { frame, childFrames } of frames) {
        frames.push(...(childFrames ?? []));
        void runAutoconsent(child, frame.id, loaded).catch(stopped);
      }
    } catch (error) {
      stopped(error);
      if (attached.get(frame) === child) {
        attached.delete(frame);
      }
      await child.detach().catch(() => undefined);
    }
  };
  page.on("framenavigated", attachFrame);
  return state;
}

async function waitWhileIn(
  state: AutoconsentState,
  pendingStates: string[],
  signal: AbortSignal,
) {
  const deadline = Date.now() + AUTOCONSENT_WAIT_MS;
  while (
    pendingStates.includes(state.lifecycle) &&
    !signal.aborted &&
    Date.now() < deadline
  ) {
    await sleep(100, undefined, { signal }).catch(() => undefined);
  }
}

export async function waitForPageLoadAndAutoconsent(
  pageLoad: Promise<unknown>,
  state: AutoconsentState | undefined,
  signal: AbortSignal,
): Promise<void> {
  if (!state) {
    await pageLoad;
    return;
  }
  await Promise.all([pageLoad, waitWhileIn(state, PENDING_STATES, signal)]);
  // A CMP may appear late. Give an active opt-out one more wait, then allow
  // dialogs to finish animating before capturing the page.
  await waitWhileIn(state, OPTING_OUT_STATES, signal);
  if (OPTED_OUT_STATES.includes(state.lifecycle)) {
    await sleep(DISMISS_SETTLE_MS, undefined, { signal }).catch(
      () => undefined,
    );
  }
}
