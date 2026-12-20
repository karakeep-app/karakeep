import { Turbopuffer } from "@turbopuffer/turbopuffer";

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
}

export type Handler = (
  req: RecordedRequest,
) => FakeResponse | undefined | Promise<FakeResponse | undefined>;

export const notFound: FakeResponse = {
  status: 404,
  body: { status: "error", error: "namespace not found" },
};

/**
 * A real SDK client whose HTTP layer is replaced by `handler`, recording every
 * request so that tests can assert on the exact bodies sent to turbopuffer
 * (which silently ignores unknown options instead of rejecting them).
 */
export function createFakeTurbopuffer(handler: Handler = () => undefined) {
  const requests: RecordedRequest[] = [];
  const fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const rawBody = init?.body ? await new Response(init.body).text() : "";
    const req: RecordedRequest = {
      method: init?.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: rawBody ? JSON.parse(rawBody) : undefined,
    };
    requests.push(req);
    const signal = init?.signal;
    const res =
      (await new Promise<FakeResponse | undefined>((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
        Promise.resolve(handler(req)).then(resolve, reject);
      })) ?? {};
    return new Response(JSON.stringify(res.body ?? {}), {
      status: res.status ?? 200,
      headers: {
        "content-type": "application/json",
        // Don't wait between retries in tests.
        "retry-after-ms": "1",
      },
    });
  };
  const client = new Turbopuffer({
    apiKey: "test-key",
    baseURL: "https://tpuf.test",
    region: null,
    fetch,
    telemetry: false,
    maxRetries: 2,
  });
  return { client, requests };
}

/** A query response with these rows (or rows with just these ids). */
export function queryResponse(rows: (string | Record<string, unknown>)[]) {
  return {
    body: {
      rows: rows.map((row) => (typeof row === "string" ? { id: row } : row)),
      billing: {},
      performance: {},
    },
  };
}
