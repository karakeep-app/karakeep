import { router } from "../index";
import { adminAppRouter } from "./admin";
import { aiProvidersAppRouter } from "./aiProviders";
import { apiKeysAppRouter } from "./apiKeys";
import { assetsAppRouter } from "./assets";
import { backupsAppRouter } from "./backups";
import { bookmarksAppRouter } from "./bookmarks";
import { configAppRouter } from "./config";
import { connectedAppsAppRouter } from "./connectedApps";
import { feedsAppRouter } from "./feeds";
import { highlightsAppRouter } from "./highlights";
import { importSessionsRouter } from "./importSessions";
import { invitesAppRouter } from "./invites";
import { listsAppRouter } from "./lists";
import { promptsAppRouter } from "./prompts";
import { problemReportsAppRouter } from "./problemReports";
import { publicBookmarks } from "./publicBookmarks";
import { referralsAppRouter } from "./referrals";
import { rulesAppRouter } from "./rules";
import { subscriptionsRouter } from "./subscriptions";
import { tagsAppRouter } from "./tags";
import { usersAppRouter } from "./users";
import { webhooksAppRouter } from "./webhooks";

export const appRouter = router({
  bookmarks: bookmarksAppRouter,
  apiKeys: apiKeysAppRouter,
  connectedApps: connectedAppsAppRouter,
  users: usersAppRouter,
  lists: listsAppRouter,
  tags: tagsAppRouter,
  prompts: promptsAppRouter,
  admin: adminAppRouter,
  aiProviders: aiProvidersAppRouter,
  feeds: feedsAppRouter,
  backups: backupsAppRouter,
  highlights: highlightsAppRouter,
  importSessions: importSessionsRouter,
  webhooks: webhooksAppRouter,
  assets: assetsAppRouter,
  rules: rulesAppRouter,
  invites: invitesAppRouter,
  publicBookmarks: publicBookmarks,
  subscriptions: subscriptionsRouter,
  referrals: referralsAppRouter,
  config: configAppRouter,
  problemReports: problemReportsAppRouter,
});
// export type definition of API
export type AppRouter = typeof appRouter;
