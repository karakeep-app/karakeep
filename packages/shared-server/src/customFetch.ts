import type { Dispatcher } from "undici";

// Dispatchers are reused across calls so that clients built per job (e.g. the
// inference, embeddings and asset-preprocessing workers) share a connection
// pool instead of opening fresh sockets each time.
let undiciModulePromise: Promise<typeof import("undici")> | undefined;
const dispatchers = new Map<string, Dispatcher>();

function getUndici() {
  undiciModulePromise ??= import("undici").catch((err) => {
    undiciModulePromise = undefined;
    throw err;
  });
  return undiciModulePromise;
}

async function getDispatcher(
  timeoutMs: number,
  proxyUrl?: string,
): Promise<{
  dispatcher: Dispatcher;
  undiciFetch: (typeof import("undici"))["fetch"];
}> {
  const { Agent, ProxyAgent, fetch: undiciFetch } = await getUndici();
  const key = `${proxyUrl ?? ""}:${timeoutMs}`;
  let dispatcher = dispatchers.get(key);
  if (!dispatcher) {
    const opts = { headersTimeout: timeoutMs, bodyTimeout: timeoutMs };
    dispatcher = proxyUrl
      ? new ProxyAgent({ uri: proxyUrl, ...opts })
      : new Agent(opts);
    dispatchers.set(key, dispatcher);
  }
  return { dispatcher, undiciFetch };
}

// Creates a fetch whose undici headers/body timeouts match the given timeout.
// Without this, undici's defaults (5 mins) cut off slow inference requests
// regardless of the configured timeout. We use undici's own fetch alongside
// its Agent so that the fetch and the dispatcher come from the same undici copy.
export function createCustomFetch(
  timeoutMs: number,
  proxyUrl?: string,
): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const { dispatcher, undiciFetch } = await getDispatcher(
      timeoutMs,
      proxyUrl,
    );
    return undiciFetch(
      input as Parameters<typeof undiciFetch>[0],
      { ...init, dispatcher } as Parameters<typeof undiciFetch>[1],
    );
  }) as unknown as typeof fetch;
}
