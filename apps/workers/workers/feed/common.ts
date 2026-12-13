// What the feed worker shares with the two FeedFetcher implementations: the
// local one (localFeedFetcher.ts) and the client of a remote sandbox
// (remoteFeedFetcher.ts). A FeedFetcher fetches and parses the (untrusted)
// feed, and does nothing that touches the database.

import type { z } from "zod";

import type { zFetchFeedResponseSchema } from "../sandbox/protocol";

/** The feed worker's job timeout, which the remote sandbox also stops at. */
export const FEED_JOB_TIMEOUT_SEC = 30;

export interface FeedFetchRequest {
  jobId: string;
  url: string;
  abortSignal: AbortSignal;
}

/**
 * The feed's items, or why it couldn't be fetched or parsed ("failed"). A
 * failed feed is tried again at the next scheduled fetch, not retried.
 */
export type FeedFetchResult = z.infer<typeof zFetchFeedResponseSchema>;

export interface FeedFetcher {
  /**
   * Fetches the feed and parses its items. Throws when the job should be
   * retried: the job was stopped, or the remote sandbox is unreachable.
   */
  fetch(req: FeedFetchRequest): Promise<FeedFetchResult>;
}
