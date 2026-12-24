import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Context } from "@karakeep/trpc";

import tweets from "./tweets";

const fetchMock = vi.fn<typeof fetch>();

function request(path: string, user: unknown = { id: "user_1" }) {
  return new Hono<{ Variables: { ctx: Context } }>()
    .use(async (c, next) => {
      c.set("ctx", { user, req: { ip: null } } as Context);
      await next();
    })
    .route("/tweets", tweets)
    .request(path);
}

describe("GET /tweets/:tweetId", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("returns the tweet and sends the origin X requires", async () => {
    const tweet = { __typename: "Tweet", id_str: "20" };
    fetchMock.mockResolvedValue(Response.json(tweet));

    const res = await request("/tweets/20");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: tweet });
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(url as string).searchParams.get("id")).toBe("20");
    expect(new Headers(init?.headers).get("origin")).toBe(
      "https://platform.twitter.com",
    );
  });

  it.each([
    ["deleted", () => new Response(null, { status: 404 })],
    ["private", () => Response.json({ __typename: "TweetTombstone" })],
    ["empty", () => Response.json({})],
  ])("returns 404 for a %s tweet", async (_, response) => {
    fetchMock.mockResolvedValue(response());
    expect((await request("/tweets/20")).status).toBe(404);
  });

  it.each([
    [
      "rejects the request",
      () => Promise.resolve(Response.json({ error: "x" }, { status: 403 })),
    ],
    ["is unreachable", () => Promise.reject(new Error("network"))],
  ])("returns an uncached 502 when X %s", async (_, response) => {
    fetchMock.mockImplementation(response);
    const res = await request("/tweets/20");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBeNull();
  });

  it("rejects bad ids and signed-out users without calling X", async () => {
    expect((await request("/tweets/abc")).status).toBe(400);
    expect((await request("/tweets/20", null)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
