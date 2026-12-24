import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { fetchTweet } from "react-tweet/api";
import { z } from "zod";

import logger from "@karakeep/shared/logger";

import { authMiddleware } from "../middlewares/auth";
import { createRateLimitMiddleware } from "../middlewares/rateLimit";

const FETCH_TIMEOUT_MS = 10_000;

// Used by the web app's X renderer. X only accepts requests with an `Origin`
// header that browsers don't let us set, so the tweet is fetched from here.
const app = new Hono().use(authMiddleware).get(
  "/:tweetId",
  createRateLimitMiddleware({
    name: "tweets.get",
    windowMs: 60 * 1000,
    maxRequests: 60,
  }),
  zValidator("param", z.object({ tweetId: z.string().regex(/^\d{1,19}$/) })),
  async (c) => {
    const { tweetId } = c.req.valid("param");
    let tweet;
    try {
      tweet = await fetchTweet(tweetId, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (e) {
      logger.error(`Failed to fetch tweet ${tweetId}: ${e}`);
      return c.json({ error: "Failed to fetch tweet" }, 502);
    }
    if (!tweet.data) {
      return c.json({ error: "Tweet not found" }, 404);
    }
    c.header("Cache-Control", "private, max-age=3600");
    return c.json({ data: tweet.data });
  },
);

export default app;
