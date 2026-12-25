import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { isForeignKeyConstraintError } from "@karakeep/db";
import { aiProvidersTable, aiTaskAssignmentsTable } from "@karakeep/db/schema";
import {
  zAiProviderSchema,
  zAiTaskAssignmentSchema,
  zAiTaskSchema,
  zNewAiProviderSchema,
  zSetAiTaskAssignmentSchema,
  zUpdateAiProviderSchema,
} from "@karakeep/shared/types/aiProviders";

import { createAdminScopedProcedure, router } from "../index";

const adminAiProvidersProcedure = createAdminScopedProcedure("system");

function toPublicProvider(provider: typeof aiProvidersTable.$inferSelect) {
  const { apiKey, ...rest } = provider;
  return {
    ...rest,
    hasApiKey: apiKey !== null && apiKey !== "",
  };
}

export const aiProvidersAppRouter = router({
  listProviders: adminAiProvidersProcedure
    .output(z.object({ providers: z.array(zAiProviderSchema) }))
    .query(async ({ ctx }) => {
      const providers = await ctx.db.query.aiProvidersTable.findMany();
      return { providers: providers.map(toPublicProvider) };
    }),

  createProvider: adminAiProvidersProcedure
    .input(zNewAiProviderSchema)
    .output(zAiProviderSchema)
    .mutation(async ({ ctx, input }) => {
      if (input.kind === "ollama" && !input.baseUrl) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "An Ollama provider requires a base URL",
        });
      }
      const [provider] = await ctx.db
        .insert(aiProvidersTable)
        .values({
          name: input.name,
          kind: input.kind,
          baseUrl: input.baseUrl ? input.baseUrl : null,
          apiKey: input.apiKey ?? null,
        })
        .returning();
      return toPublicProvider(provider);
    }),

  updateProvider: adminAiProvidersProcedure
    .input(zUpdateAiProviderSchema)
    .output(zAiProviderSchema)
    .mutation(async ({ ctx, input }) => {
      const { providerId, ...rest } = input;
      const existing = await ctx.db.query.aiProvidersTable.findFirst({
        where: eq(aiProvidersTable.id, providerId),
      });
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      const resultingBaseUrl =
        rest.baseUrl !== undefined ? rest.baseUrl : existing.baseUrl;
      if (existing.kind === "ollama" && !resultingBaseUrl) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "An Ollama provider requires a base URL",
        });
      }
      const [provider] = await ctx.db
        .update(aiProvidersTable)
        .set({
          ...(rest.name !== undefined ? { name: rest.name } : {}),
          ...(rest.baseUrl !== undefined
            ? { baseUrl: rest.baseUrl ? rest.baseUrl : null }
            : {}),
          // An empty string clears the key; omitting the field keeps it.
          ...(rest.apiKey !== undefined
            ? { apiKey: rest.apiKey === "" ? null : rest.apiKey }
            : {}),
        })
        .where(eq(aiProvidersTable.id, providerId))
        .returning();
      if (!provider) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      return toPublicProvider(provider);
    }),

  deleteProvider: adminAiProvidersProcedure
    .input(z.object({ providerId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        await ctx.db
          .delete(aiProvidersTable)
          .where(eq(aiProvidersTable.id, input.providerId));
      } catch (e) {
        if (isForeignKeyConstraintError(e)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "This provider is assigned to a task. Reassign or clear that task first.",
          });
        }
        throw e;
      }
    }),

  listTaskAssignments: adminAiProvidersProcedure
    .output(z.object({ assignments: z.array(zAiTaskAssignmentSchema) }))
    .query(async ({ ctx }) => {
      const assignments = await ctx.db.query.aiTaskAssignmentsTable.findMany({
        with: { provider: true },
      });
      return {
        assignments: assignments.map((a) => ({
          task: a.task,
          providerId: a.providerId,
          providerName: a.provider.name,
          model: a.model,
        })),
      };
    }),

  setTaskAssignment: adminAiProvidersProcedure
    .input(zSetAiTaskAssignmentSchema)
    .output(zAiTaskAssignmentSchema)
    .mutation(async ({ ctx, input }) => {
      const provider = await ctx.db.query.aiProvidersTable.findFirst({
        where: eq(aiProvidersTable.id, input.providerId),
      });
      if (!provider) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Provider not found",
        });
      }
      await ctx.db
        .insert(aiTaskAssignmentsTable)
        .values({
          task: input.task,
          providerId: input.providerId,
          model: input.model,
        })
        .onConflictDoUpdate({
          target: aiTaskAssignmentsTable.task,
          set: { providerId: input.providerId, model: input.model },
        });
      return {
        task: input.task,
        providerId: provider.id,
        providerName: provider.name,
        model: input.model,
      };
    }),

  clearTaskAssignment: adminAiProvidersProcedure
    .input(z.object({ task: zAiTaskSchema }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(aiTaskAssignmentsTable)
        .where(eq(aiTaskAssignmentsTable.task, input.task));
    }),
});
