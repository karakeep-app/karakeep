import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import {
  oauthAccessTokens,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "@karakeep/db/schema";
import { addLogFields } from "@karakeep/shared-server";

import { createEventLogMiddleware, router, sessionProcedure } from "../index";

// The OAuth (MCP) clients that the user allowed to access their account.
export const connectedAppsAppRouter = router({
  list: sessionProcedure
    .output(
      z.object({
        apps: z.array(
          z.object({
            clientId: z.string(),
            name: z.string().nullable(),
            uri: z.string().nullable(),
            connectedAt: z.date().nullable(),
          }),
        ),
      }),
    )
    .query(async ({ ctx }) => {
      const apps = await ctx.db
        .select({
          clientId: oauthConsents.clientId,
          name: oauthClients.name,
          uri: oauthClients.uri,
          connectedAt: oauthConsents.createdAt,
        })
        .from(oauthConsents)
        .innerJoin(
          oauthClients,
          eq(oauthClients.clientId, oauthConsents.clientId),
        )
        .where(eq(oauthConsents.userId, ctx.user.id))
        .orderBy(desc(oauthConsents.createdAt));
      return { apps };
    }),
  // Deleting the consent makes the MCP endpoint and the API reject the access
  // tokens that were already issued, and deleting the refresh tokens keeps the
  // app from getting new ones.
  disconnect: sessionProcedure
    .use(createEventLogMiddleware("connectedApp.disconnect"))
    .input(z.object({ clientId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      addLogFields<"connectedApp.disconnect">({
        "connectedApp.client_id": input.clientId,
      });
      await ctx.db.transaction((tx) => {
        const deleted = tx
          .delete(oauthConsents)
          .where(
            and(
              eq(oauthConsents.userId, ctx.user.id),
              eq(oauthConsents.clientId, input.clientId),
            ),
          )
          .returning({ id: oauthConsents.id })
          .all();
        if (deleted.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Connected app not found",
          });
        }
        for (const table of [oauthAccessTokens, oauthRefreshTokens]) {
          tx.delete(table)
            .where(
              and(
                eq(table.userId, ctx.user.id),
                eq(table.clientId, input.clientId),
              ),
            )
            .run();
        }
      });
    }),
});
