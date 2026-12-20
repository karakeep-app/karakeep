// A FeedFetcher that has the remote sandbox fetch and parse the feed. Used by
// the feed worker when SANDBOX_REMOTE_URL is set.

import type { FeedFetcher } from "./common";
import { postToSandbox } from "../sandbox/client";
import { zFetchFeedResponseSchema } from "../sandbox/protocol";

export const remoteFeedFetcher: FeedFetcher = {
  // Any error status means the sandbox couldn't do the work, so it throws and
  // the job is retried. A feed that fails to fetch or parse is a "failed"
  // result.
  fetch: async ({ jobId, url, abortSignal }) => {
    const response = await postToSandbox(
      "fetch-feed",
      { jobId, url },
      { signal: abortSignal },
    );
    return zFetchFeedResponseSchema.parse(await response.json());
  },
};
