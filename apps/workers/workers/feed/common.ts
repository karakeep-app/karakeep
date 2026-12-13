// What the feed worker shares with the two FeedFetcher implementations: the
// local one (localFeedFetcher.ts) and the client of a remote sandbox
// (remoteFeedFetcher.ts). A FeedFetcher fetches and parses the (untrusted)
// feed, and does nothing that touches the database.

/** The feed worker's job timeout, which the remote sandbox also stops at. */
export const FEED_JOB_TIMEOUT_SEC = 30;

export interface FeedFetchRequest {
  jobId: string;
  url: string;
  abortSignal: AbortSignal;
}

export interface FeedItem {
  guid?: string;
  link?: string;
  title?: string;
  categories?: string[];
}

export type FeedFetchResult =
  | { status: "fetched"; items: FeedItem[] }
  /**
   * The feed couldn't be fetched or parsed. It's tried again at the next
   * scheduled fetch, not retried.
   */
  | { status: "failed"; reason: string; statusCode?: number };

export interface FeedFetcher {
  /**
   * Fetches the feed and parses its items. Throws when the job should be
   * retried (e.g. the remote sandbox is unreachable).
   */
  fetch(req: FeedFetchRequest): Promise<FeedFetchResult>;
}
