// Shared helpers for the turbopuffer search and vector store plugins.
import type { ClientOptions, Filter } from "@turbopuffer/turbopuffer";
import { APIError, NotFoundError, Turbopuffer } from "@turbopuffer/turbopuffer";
import { z } from "zod";

import type { FilterQuery } from "@karakeep/shared/search";

export const turbopufferEnv = z
  .object({
    TURBOPUFFER_API_KEY: z.string().optional(),
    // e.g. "aws-eu-central-1". The API is reached at https://{region}.turbopuffer.com.
    TURBOPUFFER_REGION: z.string().optional(),
    // Full base URL override (e.g. a proxy). Takes precedence over the region.
    TURBOPUFFER_BASE_URL: z.string().url().optional(),
    TURBOPUFFER_NAMESPACE_PREFIX: z
      .string()
      .regex(/^[A-Za-z0-9\-_.]+$/)
      // `<prefix>-vec`'s full-text namespaces would be named like
      // `<prefix>`'s vector namespaces, and clearing one would delete the other.
      .refine((prefix) => !prefix.endsWith("-vec"), "must not end with -vec")
      .default("karakeep"),
    // "eventual" lets turbopuffer answer from a cached view of the namespace
    // that can be up to a minute old, skipping the check for newer writes
    // (about 10ms per query). "strong" always includes the latest writes.
    TURBOPUFFER_QUERY_CONSISTENCY: z
      .enum(["eventual", "strong"])
      .default("eventual"),
    // Search index writes are grouped per user into one request, sent when
    // it has this many documents or this long after its first one.
    TURBOPUFFER_BATCH_SIZE: z.coerce.number().int().positive().default(50),
    TURBOPUFFER_BATCH_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(500),
  })
  .parse(process.env);

export type QueryConsistency = "eventual" | "strong";

/** Query parameters for a consistency level. Strong is turbopuffer's default. */
export function consistencyParams(level: QueryConsistency) {
  return level === "eventual"
    ? { consistency: { level: "eventual" as const } }
    : {};
}

export function isTurbopufferConfigured(): boolean {
  return (
    !!turbopufferEnv.TURBOPUFFER_API_KEY &&
    (!!turbopufferEnv.TURBOPUFFER_REGION ||
      !!turbopufferEnv.TURBOPUFFER_BASE_URL)
  );
}

export function warnIfTurbopufferMisconfigured(pluginName: string) {
  if (turbopufferEnv.TURBOPUFFER_API_KEY && !isTurbopufferConfigured()) {
    console.warn(
      `[${pluginName}] TURBOPUFFER_API_KEY is set, but neither TURBOPUFFER_REGION nor TURBOPUFFER_BASE_URL is. The plugin is disabled.`,
    );
  }
}

export function createTurbopufferClient(
  overrides: Partial<ClientOptions> = {},
): Turbopuffer {
  const baseURL = turbopufferEnv.TURBOPUFFER_BASE_URL ?? null;
  return new Turbopuffer({
    apiKey: turbopufferEnv.TURBOPUFFER_API_KEY,
    // Pass explicit nulls so that the SDK doesn't read its own env defaults.
    baseURL,
    region: baseURL ? null : (turbopufferEnv.TURBOPUFFER_REGION ?? null),
    // The SDK retries connection errors, 408, 409, 429 and 5xx with
    // exponential backoff (honouring retry-after headers).
    maxRetries: 4,
    timeout: 30_000,
    // Gzip request bodies (over 1KB) and responses. Bookmark content is
    // mostly text, which compresses well.
    compression: true,
    telemetry: false,
    ...overrides,
  });
}

export function isNotFound(error: unknown): boolean {
  return error instanceof NotFoundError;
}

/**
 * Whether a failed write definitely did not reach the store. turbopuffer
 * rejects 4xx requests before applying them, but 408/409/429 are retried by the
 * SDK, so the final failure says nothing about whether an earlier attempt
 * landed. Connection errors, timeouts and 5xx responses are likewise
 * inconclusive.
 */
export function isDefiniteWriteFailure(error: unknown): boolean {
  if (!(error instanceof APIError)) {
    return false;
  }
  const status = error.status;
  if (status === undefined) {
    return false;
  }
  return status >= 400 && status < 500 && ![408, 409, 429].includes(status);
}

/**
 * Deletes a namespace. A namespace that doesn't exist counts as deleted.
 */
export async function deleteNamespace(
  client: Turbopuffer,
  namespace: string,
): Promise<void> {
  try {
    await client.namespace(namespace).deleteAll();
  } catch (error) {
    if (isNotFound(error)) {
      return;
    }
    throw error;
  }
}

export async function listNamespaces(
  client: Turbopuffer,
  prefix: string,
): Promise<string[]> {
  const names: string[] = [];
  // The page iterator follows the `next_cursor` of each page.
  for await (const ns of client.namespaces({ prefix, page_size: 1000 })) {
    names.push(ns.id);
  }
  return names;
}

export async function deleteNamespaces(
  client: Turbopuffer,
  namespaces: string[],
  concurrency = 8,
): Promise<void> {
  const queue = [...namespaces];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let ns = queue.shift(); ns !== undefined; ns = queue.shift()) {
        await deleteNamespace(client, ns);
      }
    }),
  );
}

/**
 * Translates search and vector store filters (on bookmark ids). Returns null
 * when they can't match anything (e.g. `id IN []`).
 */
export function toFilters(
  filters: readonly FilterQuery[] | undefined,
): Filter[] | null {
  const clauses: Filter[] = [];
  for (const f of filters ?? []) {
    switch (f.type) {
      case "eq":
        clauses.push([f.field, "Eq", f.value]);
        break;
      case "in":
        if (f.values.length === 0) {
          return null;
        }
        clauses.push([f.field, "In", f.values]);
        break;
      default: {
        const exhaustiveCheck: never = f;
        throw new Error(
          `Unhandled filter type: ${JSON.stringify(exhaustiveCheck)}`,
        );
      }
    }
  }
  return clauses;
}

export function combineFilters(clauses: Filter[]): Filter | undefined {
  if (clauses.length === 0) {
    return undefined;
  }
  return clauses.length === 1 ? clauses[0] : ["And", clauses];
}

export function groupByUserId<T extends { userId: string }>(
  documents: readonly T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const doc of documents) {
    const group = groups.get(doc.userId);
    if (group) {
      group.push(doc);
    } else {
      groups.set(doc.userId, [doc]);
    }
  }
  return groups;
}
