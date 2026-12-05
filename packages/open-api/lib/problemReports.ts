import { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import * as z from "zod";

import { zSubmitProblemReportSchema } from "@karakeep/shared/types/problemReports";

import { BearerAuth } from "./common";
import { ErrorSchema, UnauthorizedResponse } from "./errors";

export const registry = new OpenAPIRegistry();

registry.registerPath({
  operationId: "submitProblemReport",
  method: "post",
  path: "/problem-reports",
  description:
    "Report a problem or send feedback to the administrator of this Karakeep server. " +
    "The report is emailed to the administrator along with the reporter's account details " +
    "and a report ID that is also logged server-side. Requires problem reports to be enabled on the server.",
  summary: "Submit a problem report",
  tags: ["Problem Reports"],
  security: [{ [BearerAuth.name]: [] }],
  request: {
    body: {
      description: "The problem report to submit.",
      required: true,
      content: {
        "application/json": {
          schema: zSubmitProblemReportSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "The report was sent to the server administrator.",
      content: {
        "application/json": {
          schema: z.object({
            reportId: z
              .string()
              .describe(
                "A reference ID for the report, also logged server-side.",
              ),
          }),
        },
      },
    },
    401: UnauthorizedResponse,
    412: {
      description: "Problem reports are not enabled on this server.",
      content: {
        "application/json": {
          schema: ErrorSchema,
        },
      },
    },
  },
});
