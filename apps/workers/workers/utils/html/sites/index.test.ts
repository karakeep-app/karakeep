import { afterEach, expect, test, vi } from "vitest";

import { getSiteEnv } from "./index";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("the Reddit API credentials are only handed out for Reddit pages", () => {
  vi.stubEnv("REDDIT_CLIENT_ID", "id");
  vi.stubEnv("REDDIT_CLIENT_SECRET", "secret");

  expect(getSiteEnv("https://www.reddit.com/r/cpp/comments/abc123/")).toEqual({
    REDDIT_CLIENT_ID: "id",
    REDDIT_CLIENT_SECRET: "secret",
  });
  expect(getSiteEnv("https://example.com/r/cpp/comments/abc123/")).toEqual({});
  expect(getSiteEnv("https://reddit.com.evil.example/")).toEqual({});
  expect(getSiteEnv("https://www.reddit.example/r/cpp/")).toEqual({});
});
