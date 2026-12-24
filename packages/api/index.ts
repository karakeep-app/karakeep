import { httpInstrumentationMiddleware } from "@hono/otel";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger as loggerMiddleware } from "hono/logger";
import { poweredBy } from "hono/powered-by";
import { routePath } from "hono/route";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { Context } from "@karakeep/trpc";

import trpcAdapter from "./middlewares/trpcAdapter";
import admin from "./routes/admin";
import assets from "./routes/assets";
import backups from "./routes/backups";
import bookmarks from "./routes/bookmarks";
import feeds from "./routes/feeds";
import health from "./routes/health";
import highlights from "./routes/highlights";
import lists from "./routes/lists";
import metrics, { registerMetrics } from "./routes/metrics";
import problemReports from "./routes/problemReports";
import publicRoute from "./routes/public";
import rss from "./routes/rss";
import tags from "./routes/tags";
import trpc from "./routes/trpc";
import tweets from "./routes/tweets";
import users from "./routes/users";
import version from "./routes/version";
import webhooks from "./routes/webhooks";

const v1 = new Hono<{
  Variables: {
    ctx: Context;
  };
}>()
  .route("/highlights", highlights)
  .route("/bookmarks", bookmarks)
  .route("/lists", lists)
  .route("/tags", tags)
  .route("/users", users)
  .route("/assets", assets)
  .route("/admin", admin)
  .route("/rss", rss)
  .route("/backups", backups)
  .route("/feeds", feeds)
  .route("/problem-reports", problemReports);

const app = new Hono<{
  Variables: {
    // This is going to be coming from the web app
    ctx: Context;
  };
}>()
  .use(
    loggerMiddleware((str: string) => {
      logger.info(str);
    }),
  )
  .use(poweredBy());

// Add OpenTelemetry middleware if tracing is enabled
if (serverConfig.tracing.enabled) {
  app.use(
    "*",
    httpInstrumentationMiddleware({
      serviceName: `${serverConfig.tracing.serviceName}-api`,
      serviceVersion: serverConfig.serverVersion ?? "unknown",
      // Hono v5 restores the middleware's own route ("/*") after next(), so
      // report the route of the matched handler instead.
      getRoute: (c) => routePath(c, -1),
      spanNameFactory: (c) => `${c.req.method} ${routePath(c, -1)}`,
    }),
  );
}

app.use(
  cors({
    origin: "*",
    allowHeaders: ["Authorization", "Content-Type"],
    credentials: true,
  }),
);

if (serverConfig.prometheus.enabled) {
  app.use("*", registerMetrics);
}

app
  .use(async (c, next) => {
    // Ensure that the ctx is set
    if (!c.var.ctx) {
      throw new Error("Context is not set");
    }
    await next();
  })
  .use(trpcAdapter)
  .route("/health", health)
  .route("/version", version)
  .route("/trpc", trpc)
  .route("/v1", v1)
  .route("/assets", assets)
  .route("/tweets", tweets)
  .route("/public", publicRoute)
  .route("/metrics", metrics)
  .route("/webhooks", webhooks);

export default app;
