import { createContextFromRequest } from "@/server/api/client";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { handle } from "@hono/vercel";

import allApp from "@karakeep/api";
import serverConfig from "@karakeep/shared/config";
import { Context } from "@karakeep/trpc";

export const runtime = "nodejs";

export const nextAuth = createMiddleware<{
  Variables: {
    ctx: Context;
  };
}>(async (c, next) => {
  const ctx = await createContextFromRequest(c.req.raw);
  c.set("ctx", ctx);
  await next();
});

// Points OAuth clients to where they can get an access token (RFC 9728).
const oauthChallenge = createMiddleware(async (c, next) => {
  await next();
  if (c.res.status === 401 && serverConfig.auth.oauthServer.enabled) {
    const error = c.req.header("Authorization")?.startsWith("Bearer ")
      ? 'error="invalid_token", '
      : "";
    c.res.headers.set(
      "WWW-Authenticate",
      `Bearer ${error}resource_metadata="${serverConfig.publicUrl}/.well-known/oauth-protected-resource/api"`,
    );
    // Browsers don't let clients on other origins read it otherwise.
    c.res.headers.append("Access-Control-Expose-Headers", "WWW-Authenticate");
  }
});

const app = new Hono()
  .basePath("/api")
  .use("/v1/*", oauthChallenge)
  .use(nextAuth)
  .route("/", allApp);

export const GET = handle(app);
export const POST = handle(app);
export const PATCH = handle(app);
export const DELETE = handle(app);
export const OPTIONS = handle(app);
export const PUT = handle(app);
