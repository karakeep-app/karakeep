import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";

import { zSubmitProblemReportSchema } from "@karakeep/shared/types/problemReports";

import { authMiddleware } from "../middlewares/auth";

const app = new Hono()
  .use(authMiddleware)

  // POST /problem-reports
  .post("/", zValidator("json", zSubmitProblemReportSchema), async (c) => {
    const body = c.req.valid("json");
    const resp = await c.var.api.problemReports.submit(body);
    return c.json(resp, 201);
  });

export default app;
