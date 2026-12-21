// Import stats to register Prometheus metrics
import "@karakeep/trpc/stats";

import { prometheus } from "@hono/prometheus";
import type { Context } from "hono";
import { Hono } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { routePath } from "hono/route";
import { register } from "prom-client";

import serverConfig from "@karakeep/shared/config";

type PrometheusHandlers = ReturnType<typeof prometheus>;

// @hono/prometheus reads c.req.routePath, which Hono v5 removed. Replace its
// route label with the route of the matched handler.
const routeLabel = {
  labelNames: ["method", "status", "ok"],
  customLabels: { route: (c: Context) => routePath(c, -1) },
};

const globalForPrometheus = globalThis as typeof globalThis & {
  __karakeepApiPrometheus?: PrometheusHandlers;
};

const prometheusHandlers = (globalForPrometheus.__karakeepApiPrometheus ??=
  prometheus({
    registry: register,
    prefix: "karakeep_",
    collectDefaultMetrics: serverConfig.prometheus.enabled,
    metricOptions: { requestDuration: routeLabel, requestsTotal: routeLabel },
  }));

export const { printMetrics, registerMetrics } = prometheusHandlers;

const app = new Hono().get(
  "/",
  bearerAuth({ token: serverConfig.prometheus.metricsToken }),
  printMetrics,
);

export default app;
