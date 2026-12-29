import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { addLogFields } from "@karakeep/shared-server";
import { zAdminUserSchema } from "@karakeep/shared/types/admin";
import { API_KEY_FULL_ACCESS_SCOPE } from "@karakeep/shared/types/apiKeys";
import {
  zUpdateUserProfileSchema,
  zUpdateUserSettingsSchema,
  zUserSettingsSchema,
  zUserBookmarkCountsResponseSchema,
  zUserStatsResponseSchema,
  zWhoAmIResponseSchema,
  zWrappedStatsResponseSchema,
} from "@karakeep/shared/types/users";
import { WRAPPED_YEAR } from "@karakeep/shared/wrapped";

import {
  createAdminScopedProcedure,
  createEventLogMiddleware,
  createScopedAuthedProcedure,
  router,
} from "../index";
import { User } from "../models/users";

const usersProcedure = createScopedAuthedProcedure("users");
const adminUsersProcedure = createAdminScopedProcedure("users");

export const usersAppRouter = router({
  list: adminUsersProcedure
    .output(
      z.object({
        users: z.array(zAdminUserSchema),
      }),
    )
    .query(async ({ ctx }) => {
      const users = await User.getAll(ctx);
      return {
        users: users.map((u) => u.user),
      };
    }),
  delete: adminUsersProcedure
    .use(createEventLogMiddleware("user.delete"))
    .input(
      z.object({
        userId: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.id == input.userId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Cannot delete own account as an admin",
        });
      }
      addLogFields<"user.delete">({
        "user.deleted_id": input.userId,
        "user.deleted_by": "admin",
      });
      await User.deleteAsAdmin(ctx, input.userId);
    }),
  // Only sessions and full access API keys can delete the account. The mobile
  // app does it with the full access key it gets on sign in.
  deleteAccount: usersProcedure
    .use(({ ctx, next }) => {
      const allowed =
        ctx.auth?.type === "session" ||
        (ctx.auth?.type === "apiKey" &&
          ctx.auth.scopes.includes(API_KEY_FULL_ACCESS_SCOPE));
      if (!allowed) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Deleting the account requires an API key with full access",
        });
      }
      return next();
    })
    .use(createEventLogMiddleware("user.delete"))
    .input(
      z.object({
        password: z.string().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      addLogFields<"user.delete">({
        "user.deleted_id": ctx.user.id,
        "user.deleted_by": "self",
      });
      const user = await User.fromCtx(ctx);
      await user.deleteAccount(input.password);
    }),
  whoami: usersProcedure
    .output(zWhoAmIResponseSchema)
    .query(async ({ ctx }) => {
      const user = await User.fromCtx(ctx);
      return await user.asWhoAmI();
    }),
  bookmarkCounts: usersProcedure
    .output(zUserBookmarkCountsResponseSchema)
    .query(async ({ ctx }) => {
      return await User.getBookmarkCounts(ctx);
    }),
  stats: usersProcedure
    .output(zUserStatsResponseSchema)
    .query(async ({ ctx }) => {
      const user = await User.fromCtx(ctx);
      return await user.getStats();
    }),
  wrapped: usersProcedure
    .output(zWrappedStatsResponseSchema)
    .query(async ({ ctx }) => {
      const user = await User.fromCtx(ctx);
      return await user.getWrappedStats(WRAPPED_YEAR);
    }),
  hasWrapped: usersProcedure.output(z.boolean()).query(async ({ ctx }) => {
    const user = await User.fromCtx(ctx);
    return await user.hasWrapped();
  }),
  settings: usersProcedure
    .output(zUserSettingsSchema)
    .query(async ({ ctx }) => {
      const user = await User.fromCtx(ctx);
      return user.getSettings();
    }),
  updateSettings: usersProcedure
    .input(zUpdateUserSettingsSchema)
    .mutation(async ({ input, ctx }) => {
      const user = await User.fromCtx(ctx);
      await user.updateSettings(input);
    }),
  updateProfile: usersProcedure
    .input(zUpdateUserProfileSchema)
    .mutation(async ({ input, ctx }) => {
      const user = await User.fromCtx(ctx);
      await user.updateProfile(input);
    }),
  updateAvatar: usersProcedure
    .input(
      z.object({
        assetId: z.string().nullable(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const user = await User.fromCtx(ctx);
      await user.updateAvatar(input.assetId);
    }),
});
