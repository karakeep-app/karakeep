import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError, z } from "zod";

import type { DB } from "@karakeep/db/types";
import type {
  ZApiKeyAdminScopeResource,
  ZApiKeyScope,
  ZApiKeyScopeResource,
} from "@karakeep/shared/types/apiKeys";
import {
  apiKeyScopesGrantScope,
  getAdminApiKeyScope,
  getApiKeyScope,
} from "@karakeep/shared/types/apiKeys";
import { BookmarkQuotaError } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { getReadOnlyModeError } from "@karakeep/shared/readOnlyMode";

import { createRateLimitMiddleware } from "./lib/rateLimit";
import { createTracingMiddleware } from "./lib/tracing";
import {
  apiErrorsTotalCounter,
  apiRequestDurationSummary,
  apiRequestsTotalCounter,
} from "./stats";

export interface User {
  id: string;
  name?: string | null | undefined;
  email?: string | null | undefined;
  role: "admin" | "user" | null;
}

export type RequestAuth =
  | {
      type: "apiKey";
      keyId: string;
      scopes: ZApiKeyScope[];
    }
  | {
      type: "session";
    }
  | {
      // Server-initiated calls on behalf of a user (workers, impersonation).
      // These are exempt from user-facing rate limits.
      type: "internal";
    }
  | null;

export interface Context {
  user: User | null;
  auth: RequestAuth;
  db: DB;
  req: {
    ip: string | null;
  };
}

export interface AuthedContext {
  user: User;
  auth: RequestAuth;
  db: DB;
  req: {
    ip: string | null;
  };
}

// Avoid exporting the entire t-object
// since it's not very descriptive.
// For instance, the use of a t variable
// is common in i18n libraries.
const t = initTRPC.context<Context>().create({
  transformer: superjson,
  errorFormatter(opts) {
    const { shape, error } = opts;
    apiErrorsTotalCounter.inc({
      type: opts.type,
      path: opts.path,
      code: error.code,
    });
    return {
      ...shape,
      message:
        error.code === "INTERNAL_SERVER_ERROR" &&
        process.env.NODE_ENV === "production"
          ? "Internal server error"
          : shape.message,
      data: {
        ...shape.data,
        zodError:
          error.code === "BAD_REQUEST" && error.cause instanceof ZodError
            ? z.flattenError(error.cause)
            : null,
        // Set to the user's bookmark quota when this is what they ran into.
        bookmarkQuota:
          error.cause instanceof BookmarkQuotaError ? error.cause.quota : null,
      },
    };
  },
});
export const createCallerFactory = t.createCallerFactory;
// Base router and procedure helpers
export const router = t.router;
export const procedure = t.procedure
  .use(function rejectMutationsInReadOnlyModes(opts) {
    if (opts.type !== "mutation") {
      return opts.next();
    }
    const message = getReadOnlyModeError(serverConfig);
    if (message) {
      throw new TRPCError({
        message,
        code: "FORBIDDEN",
      });
    }
    return opts.next();
  })
  .use(async (opts) => {
    if (!serverConfig.prometheus.enabled) {
      return opts.next();
    }
    const end = apiRequestDurationSummary.startTimer({
      path: opts.path,
      type: opts.type,
    });
    const res = await opts.next();
    apiRequestsTotalCounter.inc({
      type: opts.type,
      path: opts.path,
      is_error: res.ok ? 0 : 1,
    });
    end();
    return res;
  })
  // OpenTelemetry tracing middleware
  .use(createTracingMiddleware());

// Default public procedure rate limiting
export const publicProcedure = procedure.use(
  createRateLimitMiddleware({
    name: "globalPublic",
    windowMs: 60 * 1000,
    maxRequests: 1000,
  }),
);

export const authedProcedure = procedure
  // Default authed procedure rate limiting
  .use(
    createRateLimitMiddleware({
      name: "globalAuthed",
      windowMs: 60 * 1000,
      maxRequests: 3000,
    }),
  )
  .use(function isAuthed(opts) {
    const user = opts.ctx.user;

    if (!user?.id) {
      throw new TRPCError({ code: "UNAUTHORIZED" });
    }

    return opts.next({
      ctx: {
        user,
      },
    });
  });

function hasRequiredApiKeyScopes(
  grantedScopes: ZApiKeyScope[],
  requiredScopes: ZApiKeyScope[],
) {
  return requiredScopes.every((scope) =>
    apiKeyScopesGrantScope(grantedScopes, scope),
  );
}

function rejectApiKeyAuth(
  message = "API keys are not allowed for this endpoint",
) {
  return t.middleware((opts) => {
    if (opts.ctx.auth?.type === "apiKey") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message,
      });
    }
    return opts.next();
  });
}

export function createScopedAuthedProcedure(resource: ZApiKeyScopeResource) {
  return authedProcedure.use((opts) => {
    if (opts.ctx.auth?.type !== "apiKey") {
      return opts.next();
    }

    const access = opts.type === "query" ? "read" : "readwrite";
    const scope = getApiKeyScope(resource, access);

    if (hasRequiredApiKeyScopes(opts.ctx.auth.scopes, [scope])) {
      return opts.next();
    }

    throw new TRPCError({
      code: "FORBIDDEN",
      message: `API key is missing required scope: ${scope}`,
    });
  });
}

export const sessionProcedure = authedProcedure.use(rejectApiKeyAuth());

export function createAdminScopedProcedure(
  resource: ZApiKeyAdminScopeResource,
) {
  return authedProcedure
    .use((opts) => {
      if (opts.ctx.auth?.type !== "apiKey") {
        return opts.next();
      }

      const access = opts.type === "query" ? "read" : "readwrite";
      const scope = getAdminApiKeyScope(resource, access);

      if (hasRequiredApiKeyScopes(opts.ctx.auth.scopes, [scope])) {
        return opts.next();
      }

      throw new TRPCError({
        code: "FORBIDDEN",
        message: `API key is missing required scope: ${scope}`,
      });
    })
    .use(function isAdmin(opts) {
      const user = opts.ctx.user;
      if (user.role != "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      return opts.next(opts);
    });
}

// Export the rate limiting middleware for use in routers
export { createRateLimitMiddleware } from "./lib/rateLimit";
export { createEventLogMiddleware } from "./lib/eventLog";
export { emitRateLimitedEvent } from "./lib/rateLimitedEvent";
