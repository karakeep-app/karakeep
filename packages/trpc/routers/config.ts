import { inArray } from "drizzle-orm";

import type { DB } from "@karakeep/db/types";
import { aiTaskAssignmentsTable } from "@karakeep/db/schema";
import serverConfig, {
  buildClientConfig,
  clientConfig,
} from "@karakeep/shared/config";
import { zClientConfigSchema } from "@karakeep/shared/types/config";
import type { ZAiTask } from "@karakeep/shared/types/aiProviders";

import { publicProcedure, router } from "../index";

async function hasAiTaskAssignment(db: DB, tasks: ZAiTask[]) {
  const row = await db.query.aiTaskAssignmentsTable.findFirst({
    where: inArray(aiTaskAssignmentsTable.task, tasks),
    columns: { task: true },
  });
  return !!row;
}

export const configAppRouter = router({
  clientConfig: publicProcedure
    .output(zClientConfigSchema)
    .query(async ({ ctx }) => {
      // The env-derived flags above can't see an admin who configured AI only
      // through the DB-backed /admin/ai-providers page, so fall back to a direct
      // DB check (same no-cache precedent as the inference client factories).
      if (
        clientConfig.inference.isConfigured &&
        serverConfig.embedding.isConfigured
      ) {
        return clientConfig;
      }
      const inferenceConfigured = clientConfig.inference.isConfigured
        ? true
        : await hasAiTaskAssignment(ctx.db, [
            "textTagging",
            "imageTagging",
            "summarization",
          ]);
      const embeddingConfigured = serverConfig.embedding.isConfigured
        ? true
        : await hasAiTaskAssignment(ctx.db, ["embedding"]);
      return buildClientConfig({ inferenceConfigured, embeddingConfigured });
    }),
});
