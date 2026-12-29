import { z } from "zod";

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
