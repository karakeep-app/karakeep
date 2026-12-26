import type { BookmarkLimit } from "@karakeep/shared-react/hooks/bookmark-limit";

import { ErrorCallout } from "./ErrorCallout";
import { buttonVariants } from "./ui/button";
import { cn } from "../utils/css";

// Goes through the sign in page, which sends people who are already signed in
// on the web straight on to the subscription page.
const UPGRADE_PATH = "/signin?redirectUrl=%2Fsettings%2Fsubscription";

export function BookmarkLimitCallout({
  limit: { quota, canUpgrade },
  serverAddress,
}: {
  limit: BookmarkLimit;
  serverAddress: string;
}) {
  const count = quota.toLocaleString();
  return (
    <ErrorCallout title="Couldn't save this page">
      {canUpgrade
        ? `You've used your ${count} free ${quota === 1 ? "bookmark" : "bookmarks"}`
        : `You've reached your bookmark limit of ${count}`}
      {canUpgrade && (
        <a
          className={cn(buttonVariants({ size: "sm" }), "mt-3 flex w-fit")}
          target="_blank"
          rel="noreferrer"
          href={`${serverAddress}${UPGRADE_PATH}`}
        >
          Upgrade
        </a>
      )}
    </ErrorCallout>
  );
}
