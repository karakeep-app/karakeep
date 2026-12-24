import { load } from "cheerio";
import { Response } from "node-fetch";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../../../../network", () => ({
  fetchWithProxy: vi.fn(),
  closeResponseBody: vi.fn(),
}));

const mockConfig = vi.hoisted(() => ({
  reddit: {} as { clientId?: string; clientSecret?: string },
  proxy: {},
}));

vi.mock("@karakeep/shared/config", () => ({
  default: mockConfig,
}));

import logger from "@karakeep/shared/logger";

import { closeResponseBody, fetchWithProxy } from "../../../../../network";
import { reddit } from "./index";
import type { MetadataField, MetadataRules } from "../../extractMetadata";
import { extractMetadata } from "../../extractMetadata";
import {
  extractFromShreddit,
  getRedditPostContent,
  normalizeRedditPostUrl,
  parseRedditChallenge,
  redditMetadataRules,
} from "./metadata";

const mockedFetch = vi.mocked(fetchWithProxy);

afterEach(() => {
  vi.restoreAllMocks();
});

const POST_HTML = `
<html><body>
<shreddit-post id="t3_abc123" post-title="vector&lt;T&gt; question" author="alice"
  subreddit-prefixed-name="r/cpp" subreddit-name="cpp"
  created-timestamp="2026-10-01T12:00:00.000000+0000"
  content-href="https://example.com/article" post-type="text" score="42">
  <img src="https://styles.redditmedia.com/t5_x/snoovatar/avatar.png">
  <img src="https://preview.redd.it/pic.jpg?width=640&amp;s=sig">
  <div id="t3_abc123-post-rtjson-content"><p>Hello &amp;amp; <strong>world</strong></p></div>
</shreddit-post>
<shreddit-comment author="bob" score="5" depth="0" thingId="t1_a">
  <div id="t1_a-post-rtjson-content"><p>low score</p></div>
</shreddit-comment>
<shreddit-comment author="carol" score="50" depth="0" thingId="t1_b">
  <div id="t1_b-post-rtjson-content"><p>top comment</p></div>
  <shreddit-comment author="dave" score="99" depth="1" thingId="t1_c">
    <div id="t1_c-post-rtjson-content"><p>nested reply</p></div>
  </shreddit-comment>
</shreddit-comment>
<shreddit-comment author="erin" score="7" depth="0" thingId="t1_d">
  <div id="t1_d-post-rtjson-content"></div>
</shreddit-comment>
</body></html>`;

const postHtmlFor = (id: string) => POST_HTML.replaceAll("abc123", id);

const challengePage = (
  tokenField: string,
  tokenValue = "a".repeat(64),
  action = "/comments/abc123/",
) => `
<html><body>
<form hidden method="GET" action="${action}">
  <input type="hidden" name="solution" value="">
  <input type="hidden" name="js_challenge" value="1">
  <input type="hidden" name="${tokenField}" value="${tokenValue}">
  <input type="hidden" name="jsc_orig_r" value="">
</form>
<script>(async e=>e+e)("deadbeef")</script>
</body></html>`;

const response = (
  body: string,
  status = 200,
  headers: [string, string][] = [],
) => new Response(body, { status, headers });

interface RuleInput {
  url: string;
  htmlDom: ReturnType<typeof load>;
}

// Like the extractor, takes the first value the adapter's own rules find for a
// field; undefined leaves it to the generic rules.
const runRules = async (
  field: MetadataField,
  { url, htmlDom }: RuleInput,
  rules: MetadataRules = redditMetadataRules,
) => {
  const page = { url, $: htmlDom, metaTags: new Map(), jsonLd: [] };
  for (const rule of rules[field] ?? []) {
    const value = await rule(page);
    if (value) {
      return value;
    }
  }
  return undefined;
};

// The parse pipeline runs the metadata rules, then asks the site adapter for
// the content with just the URL. Run one rule first so the crawled DOM reaches
// the module's cache the same way, then read the provided content.
const readable = async (input: RuleInput) => {
  await runRules("title", input);
  return await getRedditPostContent(input.url);
};

const requestHeaders = (callIndex: number) =>
  (mockedFetch.mock.calls[callIndex][1] as { headers: Record<string, string> })
    .headers;

describe("extractFromShreddit", () => {
  test("extracts post fields, body, image and top-level comments", () => {
    const data = extractFromShreddit(load(POST_HTML), "abc123");

    expect(data).toBeDefined();
    expect(data?.title).toBe("vector<T> question");
    expect(data?.author).toBe("alice");
    expect(data?.subredditPrefixed).toBe("r/cpp");
    expect(data?.createdUtc).toBe(1790856000);
    // Real HTML is kept as-is: no entity decoding of the body.
    expect(data?.bodyHtml).toBe(
      "<p>Hello &amp;amp; <strong>world</strong></p>",
    );
    expect(data?.images).toEqual([
      "https://preview.redd.it/pic.jpg?width=640&s=sig",
    ]);
    expect(data?.comments.map((c) => c.author)).toEqual(["bob", "carol"]);
    expect(data?.comments[1]).toMatchObject({
      score: 50,
      body: "top comment",
      bodyHtml: "<p>top comment</p>",
    });
  });

  test("prefers a gallery image, then an i.redd.it content-href", () => {
    const gallery = extractFromShreddit(
      load(`<shreddit-post id="t3_g1" post-title="g" content-href="https://i.redd.it/x.jpg">
        <gallery-carousel><img class="media-lightbox-img" src="https://preview.redd.it/g1.jpg"></gallery-carousel>
      </shreddit-post>`),
      "g1",
    );
    expect(gallery?.images).toEqual(["https://preview.redd.it/g1.jpg"]);

    const direct = extractFromShreddit(
      load(
        `<shreddit-post id="t3_d1" post-title="d" content-href="https://i.redd.it/x.jpg"></shreddit-post>`,
      ),
      "d1",
    );
    expect(direct?.images).toEqual(["https://i.redd.it/x.jpg"]);
  });

  test("only accepts the shreddit-post matching the requested post id", () => {
    const feed = load(`<html><body>
      <shreddit-post id="t3_first1" post-title="First feed item" author="x"></shreddit-post>
      <shreddit-post id="t3_want22" post-title="Wanted" author="y"></shreddit-post>
    </body></html>`);

    expect(extractFromShreddit(feed, "want22")?.title).toBe("Wanted");
    expect(extractFromShreddit(feed, "nope33")).toBeUndefined();
  });

  test("returns undefined when the page has no shreddit-post", () => {
    expect(
      extractFromShreddit(load("<html><body>blocked</body></html>"), "abc123"),
    ).toBeUndefined();
  });
});

describe("parseRedditChallenge", () => {
  test.each(["jsc_token", "token"])(
    "answers with the %s field name it was served with",
    (field) => {
      const challenge = parseRedditChallenge(challengePage(field));
      expect(challenge).toBeDefined();
      const url = new URL(challenge!.submitUrl);
      expect(url.origin + url.pathname).toBe(
        "https://www.reddit.com/comments/abc123/",
      );
      expect(url.searchParams.get("solution")).toBe("deadbeefdeadbeef");
      expect(url.searchParams.get("js_challenge")).toBe("1");
      expect(url.searchParams.get(field)).toBe("a".repeat(64));
      expect(url.searchParams.get("jsc_orig_r")).toBe("");
      expect(
        url.searchParams.has(field === "token" ? "jsc_token" : "token"),
      ).toBe(false);
    },
  );

  test("returns undefined for a page that is not a challenge", () => {
    expect(
      parseRedditChallenge("<html><body>hello</body></html>"),
    ).toBeUndefined();
  });
});

describe("normalizeRedditPostUrl", () => {
  const canonical = "https://www.reddit.com/comments/abc123/";

  test.each([
    ["slug", "https://www.reddit.com/r/cpp/comments/abc123/some_slug/"],
    ["slugless", "https://www.reddit.com/r/cpp/comments/abc123"],
    ["no subreddit", "https://reddit.com/comments/abc123/"],
    ["fragment", "https://www.reddit.com/r/cpp/comments/abc123/some_slug/#c"],
    ["query", "https://old.reddit.com/r/cpp/comments/abc123/some_slug/?utm=x"],
    [
      "comment permalink",
      "https://www.reddit.com/r/cpp/comments/abc123/some_slug/def456/",
    ],
    ["profile post", "https://www.reddit.com/user/bob/comments/abc123/slug/"],
    // Subreddits that are named like the part of the path before the id.
    ["r/gallery", "https://www.reddit.com/r/gallery/comments/abc123/slug/"],
    ["r/comments", "https://www.reddit.com/r/comments/comments/abc123/slug/"],
  ])("%s", (_name, url) => {
    expect(normalizeRedditPostUrl(url)).toBe(canonical);
  });

  test("returns undefined for non-post and non-reddit URLs", () => {
    expect(
      normalizeRedditPostUrl("https://www.reddit.com/r/cpp/"),
    ).toBeUndefined();
    expect(
      normalizeRedditPostUrl("https://www.reddit.com/r/gallery/comments/"),
    ).toBeUndefined();
    expect(
      normalizeRedditPostUrl("https://www.reddit.com/r/gallery/s/AbCdEf1"),
    ).toBeUndefined();
    expect(
      normalizeRedditPostUrl("https://evil.example/r/cpp/comments/abc123/"),
    ).toBeUndefined();
    expect(normalizeRedditPostUrl("not a url")).toBeUndefined();
  });
});

describe("anonymous challenge flow", () => {
  const emptyDom = () => load("<html><body></body></html>");

  beforeEach(() => {
    mockedFetch.mockReset();
    vi.mocked(closeResponseBody).mockClear();
  });

  test("solves the challenge, keeps cookies across the 301 and extracts the post", async () => {
    mockedFetch
      .mockResolvedValueOnce(
        response(challengePage("jsc_token"), 200, [
          ["set-cookie", "edgebucket=eb1; Path=/; Domain=reddit.com"],
        ]),
      )
      .mockResolvedValueOnce(
        response("", 301, [
          ["location", "/r/cpp/comments/abc123/some_slug/"],
          ["set-cookie", "token_v2=tok1; Path=/; Secure"],
          ["set-cookie", "loid=loid1; Path=/"],
          ["set-cookie", "theme=; Max-Age=0; Path=/"],
        ]),
      )
      .mockResolvedValueOnce(response(POST_HTML));

    const html = await readable({
      url: "https://www.reddit.com/r/cpp/comments/abc123/some_slug/#frag",
      htmlDom: emptyDom(),
    });

    expect(mockedFetch).toHaveBeenCalledTimes(3);
    expect(mockedFetch.mock.calls[0][0]).toBe(
      "https://www.reddit.com/comments/abc123/",
    );
    // Redirect bodies are discarded unread; every request has a deadline and a
    // size cap.
    expect(closeResponseBody).toHaveBeenCalledTimes(1);
    for (const [, options] of mockedFetch.mock.calls) {
      const { signal, size } = options as { signal: AbortSignal; size: number };
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(size).toBe(10 * 1024 * 1024);
    }
    expect(requestHeaders(0)["Cookie"]).toBeUndefined();

    // The submit goes out with no Cookie header (edgebucket would make it 403).
    const submit = new URL(mockedFetch.mock.calls[1][0]);
    expect(submit.searchParams.get("solution")).toBe("deadbeefdeadbeef");
    expect(submit.searchParams.get("jsc_token")).toBe("a".repeat(64));
    expect(requestHeaders(1)["Cookie"]).toBeUndefined();

    // The page request carries every cookie collected so far.
    expect(mockedFetch.mock.calls[2][0]).toBe(
      "https://www.reddit.com/r/cpp/comments/abc123/some_slug/",
    );
    const cookie = requestHeaders(2)["Cookie"];
    expect(cookie).toContain("token_v2=tok1");
    expect(cookie).toContain("loid=loid1");
    expect(cookie).toContain("edgebucket=eb1");
    expect(cookie).not.toContain("theme");

    expect(html).toContain("<strong>world</strong>");
    expect(html).toContain("Top comments");
    expect(html!.indexOf("top comment")).toBeLessThan(
      html!.indexOf("low score"),
    );
    expect(html).not.toContain("nested reply");
  });

  test("handles a submit that answers 200 directly with the rendered page", async () => {
    mockedFetch
      .mockResolvedValueOnce(
        response(challengePage("jsc_token"), 200, [
          ["set-cookie", "edgebucket=eb2; Path=/"],
        ]),
      )
      .mockResolvedValueOnce(
        response(postHtmlFor("xyz789"), 200, [
          ["set-cookie", "token_v2=tok2; Path=/"],
        ]),
      );

    const html = await readable({
      url: "https://www.reddit.com/r/cpp/comments/xyz789/slug/",
      htmlDom: emptyDom(),
    });

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(requestHeaders(1)["Cookie"]).toBeUndefined();
    expect(html).toContain("top comment");
  });

  test.each([
    ["another host", "https://evil.example/comments/abc123/"],
    ["another Reddit host", "https://old.reddit.com/comments/abc123/"],
    ["plain HTTP", "http://www.reddit.com/comments/abc123/"],
  ])(
    "never sends a request to %s from the challenge form",
    async (name, action) => {
      mockedFetch.mockResolvedValueOnce(
        response(challengePage("jsc_token", "a".repeat(64), action), 200, [
          ["set-cookie", "edgebucket=eb3; Path=/"],
        ]),
      );

      const html = await readable({
        url: `https://www.reddit.com/r/cpp/comments/frm${name.length}/slug/`,
        htmlDom: emptyDom(),
      });

      expect(mockedFetch).toHaveBeenCalledTimes(1);
      expect(html).toBeNull();
    },
  );

  test.each([
    ["another host", "https://evil.example/next"],
    ["another Reddit host", "https://old.reddit.com/next"],
    ["plain HTTP", "http://www.reddit.com/next"],
  ])("does not follow a redirect to %s", async (name, location) => {
    mockedFetch
      .mockResolvedValueOnce(response(challengePage("jsc_token")))
      .mockResolvedValueOnce(
        response("", 301, [
          ["location", location],
          ["set-cookie", "token_v2=tok9; Path=/"],
        ]),
      );

    await readable({
      url: `https://www.reddit.com/r/cpp/comments/red${name.length}/slug/`,
      htmlDom: emptyDom(),
    });

    // The challenge's own 301 was not followed (its body was not discarded for
    // a hop); the only other request is the canonical page, with the cookies.
    expect(mockedFetch.mock.calls.map(([target]) => target)).not.toContain(
      location,
    );
    expect(closeResponseBody).not.toHaveBeenCalled();
  });

  test("ignores cookies set for another domain", async () => {
    mockedFetch
      .mockResolvedValueOnce(response(challengePage("jsc_token")))
      .mockResolvedValueOnce(
        response("", 301, [
          ["location", "/r/cpp/comments/ckd003/slug/"],
          ["set-cookie", "token_v2=tok3; Path=/; Domain=.reddit.com"],
          ["set-cookie", "stray=1; Path=/; Domain=evil.example"],
        ]),
      )
      .mockResolvedValueOnce(response(postHtmlFor("ckd003")));

    await readable({
      url: "https://www.reddit.com/r/cpp/comments/ckd003/slug/",
      htmlDom: emptyDom(),
    });

    const cookie = requestHeaders(2)["Cookie"];
    expect(cookie).toContain("token_v2=tok3");
    expect(cookie).not.toContain("stray");
  });

  test("a thread that quotes the block-page phrase is still used", async () => {
    mockedFetch.mockResolvedValueOnce(
      response(
        postHtmlFor("quo004").replace(
          "top comment",
          "I got blocked by network security again",
        ),
      ),
    );

    const html = await readable({
      url: "https://www.reddit.com/r/cpp/comments/quo004/slug/",
      htmlDom: emptyDom(),
    });

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(html).toContain("blocked by network security again");
  });

  test("uses the crawled DOM without any request when it has the post", async () => {
    const html = await readable({
      url: "https://www.reddit.com/r/cpp/comments/dom111/slug/",
      htmlDom: load(postHtmlFor("dom111")),
    });

    expect(mockedFetch).not.toHaveBeenCalled();
    expect(html).toContain("top comment");
  });

  test("ignores feed pages: no post data from non-post URLs", async () => {
    const dom = load(
      `<html><body><shreddit-post id="t3_feed01" post-title="Unrelated feed item" author="x"></shreddit-post></body></html>`,
    );
    for (const url of [
      "https://www.reddit.com/r/cpp/",
      "https://www.reddit.com/user/alice/",
      "https://www.reddit.com/",
    ]) {
      expect(await getRedditPostContent(url)).toBeNull();
      for (const field of Object.keys(redditMetadataRules) as MetadataField[]) {
        expect(await runRules(field, { url, htmlDom: dom })).toBeUndefined();
      }
    }
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test("does not use an unrelated shreddit-post from the crawled DOM", async () => {
    mockedFetch.mockResolvedValueOnce(
      response("<html><body>blocked by network security</body></html>", 403),
    );

    const html = await readable({
      url: "https://www.reddit.com/r/cpp/comments/post44/slug/",
      htmlDom: load(
        `<html><body><shreddit-post id="t3_other9" author="x"></shreddit-post></body></html>`,
      ),
    });

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(html).toBeNull();
  });

  test("stands in with the escaped DOM title when Reddit blocks the request", async () => {
    mockedFetch.mockResolvedValueOnce(
      response(
        "<html><body>You have been blocked by network security.</body></html>",
        403,
      ),
    );

    const url = "https://www.reddit.com/r/cpp/comments/blk222/slug/";
    const htmlDom = load(
      `<html><head><link rel="canonical" href="${url}"></head><body><shreddit-title title="vector<T> & friends"></shreddit-title></body></html>`,
    );
    await runRules("title", { url, htmlDom });

    // Not real content: the adapter reports none, and only offers the stand-in
    // the crawler treats as non-recovered content.
    expect(await reddit.provideContent?.(url)).toBeNull();
    expect(await reddit.provideFallbackContent?.(url)).toEqual({
      html: "<p>vector&lt;T&gt; &amp; friends</p>",
      pageWasRead: false,
    });
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  test("offers no stand-in when the post was fetched", async () => {
    const url = "https://www.reddit.com/r/cpp/comments/fnd777/slug/";
    const htmlDom = load(postHtmlFor("fnd777"));
    await readable({ url, htmlDom });

    expect(await reddit.provideContent?.(url)).toContain("top comment");
    expect(await reddit.provideFallbackContent?.(url)).toBeNull();
  });

  test("a post served without its comments is a stand-in when it's only a title", async () => {
    const info = vi.spyOn(logger, "info");
    const read = async (id: string, count: number, children = "") => {
      const url = `https://www.reddit.com/r/AskReddit/comments/${id}/slug/`;
      const htmlDom = load(
        `<shreddit-post id="t3_${id}" post-title="What now?" comment-count="${count}">${children}</shreddit-post>`,
      );
      await runRules("title", { url, htmlDom });
      return {
        content: await reddit.provideContent?.(url),
        fallback: await reddit.provideFallbackContent?.(url),
      };
    };

    expect(await read("inc001", 31)).toEqual({
      content: null,
      fallback: { html: "<p>What now?</p>", pageWasRead: true },
    });
    expect(info).toHaveBeenLastCalledWith(
      "[Reddit] Read only the title of post inc001 from the crawled page",
    );
    // Comments without any text (not loaded, or deleted since) don't count.
    expect(
      await read(
        "inc004",
        31,
        `<shreddit-comment thingid="t1_a" depth="0"></shreddit-comment>`,
      ),
    ).toEqual({
      content: null,
      fallback: { html: "<p>What now?</p>", pageWasRead: true },
    });
    // Nobody commented, so the title is the whole post.
    expect(await read("inc002", 0)).toEqual({
      content: "<p>What now?</p>",
      fallback: null,
    });
    // A picture (or a body) is content in itself.
    expect(
      await read("inc003", 31, `<img src="https://preview.redd.it/a.jpg">`),
    ).toEqual({
      content: expect.stringContaining("https://preview.redd.it/a.jpg"),
      fallback: null,
    });
    expect(mockedFetch).not.toHaveBeenCalled();
  });
});

describe("post identification through the site adapter", () => {
  // The same rules and content hooks the parse subprocess uses.
  const runRule = async (field: MetadataField, input: RuleInput) =>
    await runRules(field, input, await reddit.metadata?.());

  beforeEach(() => {
    mockedFetch.mockReset();
  });

  test("a gallery URL is a post URL", async () => {
    const url = "https://www.reddit.com/gallery/gal123";
    const htmlDom = load(postHtmlFor("gal123"));

    expect(await runRule("title", { url, htmlDom })).toBe("vector<T> question");
    expect(await reddit.provideContent?.(url)).toContain("top comment");
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test.each([
    "https://www.reddit.com/r/cpp/s/AbCdEf1",
    "https://www.reddit.com/s/AbCdEf2",
  ])("a share link takes its post from the crawled DOM: %s", async (url) => {
    const htmlDom = load(
      `<link rel="canonical" href="https://www.reddit.com/r/cpp/comments/shr456/some_slug/">` +
        postHtmlFor("shr456"),
    );

    expect(await runRule("title", { url, htmlDom })).toBe("vector<T> question");
    expect(await reddit.provideContent?.(url)).toContain("top comment");
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test("a share link falls back to the only post on the page", async () => {
    const url = "https://www.reddit.com/r/cpp/s/AbCdEf3";
    const htmlDom = load(postHtmlFor("shr789"));

    expect(await runRule("title", { url, htmlDom })).toBe("vector<T> question");
    expect(await reddit.provideContent?.(url)).toContain("top comment");
  });

  test("a share link whose page shows several posts identifies none", async () => {
    const url = "https://www.reddit.com/r/cpp/s/AbCdEf4";
    const htmlDom = load(
      `<shreddit-post id="t3_aaa111" post-title="One"></shreddit-post>
       <shreddit-post id="t3_bbb222" post-title="Two"></shreddit-post>`,
    );

    expect(await runRule("title", { url, htmlDom })).toBeUndefined();
    expect(await reddit.provideContent?.(url)).toBeNull();
    expect(await reddit.provideFallbackContent?.(url)).toBeNull();
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  test("a recommended post's title is never taken for the requested post", async () => {
    mockedFetch.mockResolvedValueOnce(
      response("<html><body>blocked by network security</body></html>", 403),
    );
    const url = "https://www.reddit.com/r/cpp/comments/req555/slug/";
    const htmlDom = load(
      `<shreddit-title title="Some other page"></shreddit-title>
       <shreddit-post id="t3_rec666" post-title="Recommended post"></shreddit-post>`,
    );

    expect(await runRule("title", { url, htmlDom })).toBeUndefined();
    expect(await reddit.provideFallbackContent?.(url)).toBeNull();
  });

  test("the page title counts when the page is the requested post's", async () => {
    mockedFetch.mockResolvedValueOnce(
      response("<html><body>blocked by network security</body></html>", 403),
    );
    const url = "https://www.reddit.com/r/cpp/comments/own777/slug/";
    const htmlDom = load(
      `<link rel="canonical" href="https://www.reddit.com/r/cpp/comments/own777/slug/">
       <shreddit-title title="Own title"></shreddit-title>`,
    );

    expect(await runRule("title", { url, htmlDom })).toBe("Own title");
  });
});

describe("login wall", () => {
  const wall = (dest?: string) =>
    `https://www.reddit.com/login/?reason=tacfl${dest ? `&dest=${encodeURIComponent(dest)}` : ""}`;
  // What the browser was left with: the wall's own markup, plus text and
  // elements that must never be mistaken for the post.
  const wallDom = () =>
    load(`<html><head><title>Log in to Reddit</title></head><body>
      <shreddit-title title="Log in to Reddit"></shreddit-title>
      <shreddit-post id="t3_wal101" post-title="Planted title"></shreddit-post>
      <img src="https://preview.redd.it/decoy.jpg">
      <p>Log in to continue</p></body></html>`);
  const runRule = async (field: MetadataField, url: string) =>
    await runRules(
      field,
      { url, htmlDom: wallDom() },
      await reddit.metadata?.(),
    );

  beforeEach(() => {
    mockedFetch.mockReset();
  });

  test("the adapter recognises the wall by its path, not its text", () => {
    expect(reddit.isWallUrl?.(wall())).toBe(true);
    expect(reddit.isWallUrl?.("https://www.reddit.com/account/login/")).toBe(
      true,
    );
    expect(reddit.isWallUrl?.("https://old.reddit.com/register")).toBe(true);
    for (const url of [
      "https://www.reddit.com/r/cpp/comments/wal101/log_in_to_reddit/",
      "https://www.reddit.com/r/login/",
      "https://www.reddit.com/login-help",
      "https://example.com/login/",
    ]) {
      expect(reddit.isWallUrl?.(url)).toBe(false);
    }
  });

  test("a valid dest identifies the post, which is fetched anonymously", async () => {
    mockedFetch.mockResolvedValueOnce(response(postHtmlFor("wal101")));
    const url = wall("https://www.reddit.com/r/cpp/comments/wal101/slug/");

    expect(await runRule("title", url)).toBe("vector<T> question");
    const html = await reddit.provideContent?.(url);

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(mockedFetch.mock.calls[0][0]).toBe(
      "https://www.reddit.com/comments/wal101/",
    );
    expect(html).toContain("top comment");
    expect(html).not.toContain("Log in");
    expect(await reddit.provideFallbackContent?.(url)).toBeNull();
  });

  test("a failed fetch gives no content and no stand-in from the wall page", async () => {
    mockedFetch.mockResolvedValue(
      response("<html><body>blocked by network security</body></html>", 403),
    );
    const url = wall("https://www.reddit.com/r/cpp/comments/wal202/slug/");

    expect(await runRule("title", url)).toBeUndefined();
    expect(await runRule("image", url)).toBeUndefined();
    expect(await runRule("author", url)).toBeUndefined();
    expect(await reddit.provideContent?.(url)).toBeNull();
    // The planted title and image in the wall page are not the post's.
    expect(await reddit.provideFallbackContent?.(url)).toBeNull();
  });

  test.each([
    ["no dest", wall()],
    ["an off-site dest", wall("https://evil.example/r/cpp/comments/wal303/s/")],
    ["a plain HTTP dest", wall("http://www.reddit.com/comments/wal304/")],
    ["another Reddit host", wall("https://old.reddit.com/comments/wal305/")],
    ["a script dest", wall("javascript:alert(1)")],
    ["a dest that is not a post", wall("https://www.reddit.com/r/cpp/")],
  ])("%s: nothing is fetched or read", async (_name, url) => {
    expect(await runRule("title", url)).toBeUndefined();
    expect(await runRule("image", url)).toBeUndefined();
    expect(await reddit.provideContent?.(url)).toBeNull();
    expect(await reddit.provideFallbackContent?.(url)).toBeNull();
    expect(mockedFetch).not.toHaveBeenCalled();
  });
});

describe("the log says where a post was read from", () => {
  const page = (id: string) => response(postHtmlFor(id));
  const challenge = () => response(challengePage("jsc_token"));
  const clearance = () =>
    response("", 200, [["set-cookie", "token_v2=tok; Path=/"]]);
  const blocked = () => response("blocked by network security", 403);

  beforeEach(() => {
    mockedFetch.mockReset();
  });

  test.each([
    ["log101", true, [], "the crawled page"],
    ["log202", false, [page], "an anonymous request"],
    [
      "log303",
      false,
      [challenge, page],
      "an anonymous request that solved Reddit's challenge",
    ],
    [
      "log404",
      false,
      [challenge, clearance, page],
      "an anonymous request that solved Reddit's challenge",
    ],
    ["log505", false, [blocked], undefined],
  ])("%s", async (id, inDom, responses, source) => {
    const info = vi.spyOn(logger, "info");
    const warn = vi.spyOn(logger, "warn");
    for (const next of responses) {
      mockedFetch.mockResolvedValueOnce(next(id));
    }

    await readable({
      url: `https://www.reddit.com/r/cpp/comments/${id}/slug/`,
      htmlDom: load(inDom ? postHtmlFor(id) : ""),
    });

    expect(mockedFetch).toHaveBeenCalledTimes(responses.length);
    expect(info.mock.calls).toEqual(
      source ? [[`[Reddit] Read post ${id} from ${source}`]] : [],
    );
    expect(warn.mock.calls).toEqual(
      source
        ? []
        : [[expect.stringContaining(`[Reddit] Couldn't read post ${id}`)]],
    );
  });
});

describe("provided content", () => {
  beforeEach(() => {
    mockedFetch.mockReset();
  });

  test("an image post keeps its picture in the readable content", async () => {
    const url = "https://www.reddit.com/r/pics/comments/img111/slug/";
    const htmlDom = load(
      `<shreddit-post id="t3_img111" post-title="A cat" content-href="https://i.redd.it/cat.jpg?a=1&amp;b=2"></shreddit-post>`,
    );

    const html = await readable({ url, htmlDom });

    expect(html).toContain("<p>A cat</p>");
    expect(html).toContain('<img src="https://i.redd.it/cat.jpg?a=1&amp;b=2"');
    expect(html).toContain('alt="A cat"');
  });

  test("a post whose body already has images is not given another", async () => {
    const url = "https://www.reddit.com/r/pics/comments/img222/slug/";
    const htmlDom = load(
      `<shreddit-post id="t3_img222" post-title="Own pics" content-href="https://i.redd.it/cat.jpg">
         <div id="t3_img222-post-rtjson-content"><p>text</p><img src="https://i.redd.it/inline.jpg"></div>
       </shreddit-post>`,
    );

    const html = await readable({ url, htmlDom });

    expect(html).toContain("inline.jpg");
    expect(html).not.toContain("cat.jpg");
  });

  test("a gallery keeps every image in order, loaded or not", async () => {
    // Each slide also has a blurred and a zoomable copy of its image. Reddit
    // only loads the first few: the others have no usable src yet.
    const slide = (name: string, attributes: string) => `
      <li><img class="post-background-image-filter" src="https://preview.redd.it/${name}.jpg?blurred">
        <figure><img class="non-lightboxed-content media-lightbox-img" ${attributes}>
          <div class="lightboxed-content hidden"><img src="https://preview.redd.it/${name}.jpg?zoomed"></div>
        </figure></li>`;
    const url = "https://www.reddit.com/gallery/gal444";
    const htmlDom = load(`
      <shreddit-post id="t3_gal444" post-title="Trip" content-href="${url}">
        <gallery-carousel><ul>
          ${slide("a", 'src="https://preview.redd.it/a.jpg?width=640&amp;s=1"')}
          ${slide("b", 'src="" data-lazy-src="https://preview.redd.it/b.jpg?width=640&amp;s=2"')}
          ${slide("c", 'data-lazy-src="https://preview.redd.it/c.jpg?width=640&amp;s=3"')}
        </ul></gallery-carousel>
        <div id="t3_gal444-post-rtjson-content"><p>Day one <img src="https://emoji.redditmedia.com/x/sun"></p></div>
      </shreddit-post>`);

    expect(await runRules("image", { url, htmlDom })).toBe(
      "https://preview.redd.it/a.jpg?width=640&s=1",
    );
    const $ = load((await readable({ url, htmlDom })) ?? "");
    expect(
      $("img")
        .map((_, el) => $(el).attr("src"))
        .get(),
    ).toEqual([
      "https://preview.redd.it/a.jpg?width=640&s=1",
      "https://preview.redd.it/b.jpg?width=640&s=2",
      "https://preview.redd.it/c.jpg?width=640&s=3",
      "https://emoji.redditmedia.com/x/sun",
    ]);
  });

  test("a post without an image doesn't get one of the page's others", async () => {
    // The generic rules take these in turn: the emoji of the subreddit's status,
    // its icon, then an advertiser's avatar.
    const page = (post: string) => `<html><body>${post}
      <img alt="r/cpp icon" src="https://styles.redditmedia.com/t5_x/styles/communityIcon_y.png">
      <img alt="u/advertiser avatar" src="https://styles.redditmedia.com/t5_z/styles/profileIcon_a.png">
      <aside><article slot="content"><img alt="" src="https://emoji.redditmedia.com/x/llama"></article></aside>
      </body></html>`;
    const image = async (url: string, post: string) =>
      (await extractMetadata(page(post), url, [redditMetadataRules])).image;

    expect(
      await image(
        "https://www.reddit.com/r/cpp/comments/txt555/slug/",
        `<shreddit-post id="t3_txt555" post-title="Just text"></shreddit-post>`,
      ),
    ).toBeNull();
    expect(
      await image(
        "https://www.reddit.com/r/cpp/comments/pic666/slug/",
        `<shreddit-post id="t3_pic666" post-title="A cat" content-href="https://i.redd.it/cat.jpg"></shreddit-post>`,
      ),
    ).toBe("https://i.redd.it/cat.jpg");
    // Pages other than posts are still left to the generic rules.
    expect(await image("https://www.reddit.com/r/cpp/", "")).toBe(
      "https://emoji.redditmedia.com/x/llama",
    );
  });

  test("a gallery's image counts once when the slide has its preview and its original", () => {
    const slide = (n: number, id: string) => `<li slot="page-${n}">
      <img class="media-lightbox-img" src="https://preview.redd.it/a-trip-v0-${id}.png?width=640&amp;s=${n}">
      <img class="media-lightbox-img" src="https://i.redd.it/${id}.png"></li>`;
    const page = load(
      `<shreddit-post id="t3_gal777"><gallery-carousel>${slide(1, "aaa111")}${slide(2, "bbb222")}</gallery-carousel></shreddit-post>`,
    );

    expect(extractFromShreddit(page, "gal777")?.images).toEqual([
      "https://preview.redd.it/a-trip-v0-aaa111.png?width=640&s=1",
      "https://preview.redd.it/a-trip-v0-bbb222.png?width=640&s=2",
    ]);
  });

  test("a video post gets its thumbnail from the player's poster", async () => {
    const image = async (id: string, poster: string) => {
      const { image } = await extractMetadata(
        `<shreddit-post id="t3_${id}" post-title="A clip" post-type="video" content-href="https://v.redd.it/${id}">
           <shreddit-player src="https://v.redd.it/${id}/HLSPlaylist.m3u8" poster="${poster}"></shreddit-player>
         </shreddit-post>`,
        `https://www.reddit.com/r/aww/comments/${id}/slug/`,
        [redditMetadataRules],
      );
      return image;
    };

    expect(
      await image(
        "vid111",
        "https://external-preview.redd.it/clip.png?width=640&amp;s=1",
      ),
    ).toBe("https://external-preview.redd.it/clip.png?width=640&s=1");
    // Like the post's other images, it has to be on one of Reddit's hosts.
    expect(await image("vid222", "https://example.com/clip.png")).toBeNull();
  });

  test("relative links and media are resolved against the page", async () => {
    const url = "https://www.reddit.com/r/test/comments/rel333/slug/";
    const htmlDom = load(`
      <shreddit-post id="t3_rel333" post-title="Links">
        <div id="t3_rel333-post-rtjson-content">
          <p><a href="/r/test/">sub</a> <a href="https://example.com/x">abs</a>
          <a href="//example.org/y">proto</a> <a href="mailto:a@b.c">mail</a></p>
          <img src="/media/pic.png" srcset="/media/pic.png 1x, /media/pic2.png 2x">
        </div>
      </shreddit-post>
      <shreddit-comment author="bob" score="5" depth="0" thingId="t1_a">
        <div id="t1_a-post-rtjson-content"><p><a href="/user/alice/">alice</a></p></div>
      </shreddit-comment>`);

    const html = await readable({ url, htmlDom });

    expect(html).toContain('href="https://www.reddit.com/r/test/"');
    expect(html).toContain('href="https://example.com/x"');
    expect(html).toContain('href="https://example.org/y"');
    expect(html).toContain('href="mailto:a@b.c"');
    expect(html).toContain('src="https://www.reddit.com/media/pic.png"');
    expect(html).toContain(
      'srcset="https://www.reddit.com/media/pic.png 1x, https://www.reddit.com/media/pic2.png 2x"',
    );
    expect(html).toContain('href="https://www.reddit.com/user/alice/"');
    expect(html).not.toMatch(/(?:href|src)="\/(?!\/)/);
  });

  test("a video post's thumbnail is its preview image, not the video", () => {
    const data = extractFromShreddit(
      load(`<shreddit-post id="t3_vid444" post-title="Clip" content-href="https://v.redd.it/abc123">
        <img src="https://preview.redd.it/clip.jpg?width=640">
      </shreddit-post>`),
      "vid444",
    );
    expect(data?.images).toEqual([
      "https://preview.redd.it/clip.jpg?width=640",
    ]);

    const videoOnly = extractFromShreddit(
      load(
        `<shreddit-post id="t3_vid555" post-title="Clip" content-href="https://v.redd.it/abc123"></shreddit-post>`,
      ),
      "vid555",
    );
    expect(videoOnly?.images).toEqual([]);
  });
});

describe("OAuth path", () => {
  const listing = [
    {
      data: {
        children: [
          {
            kind: "t3",
            data: {
              title: "Post",
              author: "alice",
              selftext_html:
                "&lt;div class=&quot;md&quot;&gt;&lt;p&gt;oauth body&lt;/p&gt;&lt;/div&gt;",
            },
          },
        ],
      },
    },
    {
      data: {
        children: [
          {
            kind: "t1",
            data: {
              author: "bob",
              body: "c1",
              body_html: "&lt;p&gt;oauth comment&lt;/p&gt;",
              score: 3,
            },
          },
        ],
      },
    },
  ];

  // The tokens below expire at once, so no test runs with another one's.
  beforeEach(() => {
    mockedFetch.mockReset();
    mockConfig.reddit = { clientId: "id", clientSecret: "secret" };
  });

  afterEach(() => {
    mockConfig.reddit = {};
    vi.useRealTimers();
  });

  test("a stalled OAuth endpoint falls back to the crawled page", async () => {
    vi.useFakeTimers();
    // Never answers; only the request's signal ends it, like a real fetch.
    mockedFetch.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    const pending = readable({
      url: "https://www.reddit.com/r/cpp/comments/oad999/slug/",
      htmlDom: load(postHtmlFor("oad999")),
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const html = await pending;

    expect(html).toContain("top comment");
    const { signal } = mockedFetch.mock.calls[0][1] as { signal: AbortSignal };
    expect(signal.aborted).toBe(true);
  });

  test("requests the canonical post, so comment permalinks share one result", async () => {
    const info = vi.spyOn(logger, "info");
    mockedFetch
      .mockResolvedValueOnce(
        response(JSON.stringify({ access_token: "tok", expires_in: 0 })),
      )
      .mockResolvedValueOnce(response(JSON.stringify(listing)));

    const emptyDom = load("<html><body></body></html>");
    const first = await readable({
      url: "https://www.reddit.com/r/cpp/comments/oau123/slug/cmt999/",
      htmlDom: emptyDom,
    });

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(mockedFetch.mock.calls[1][0]).toBe(
      "https://oauth.reddit.com/comments/oau123.json?sort=top&limit=25&depth=1",
    );
    expect(first).toContain("oauth body");
    expect(first).toContain("oauth comment");
    expect(info).toHaveBeenCalledWith(
      "[Reddit] Read post oau123 from the Reddit API",
    );

    // A different permalink of the same post reuses the cached result.
    const second = await readable({
      url: "https://www.reddit.com/r/cpp/comments/oau123/slug/other77/",
      htmlDom: emptyDom,
    });
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(second).toBe(first);
  });

  test("an answer without the post falls back to the crawled page", async () => {
    const info = vi.spyOn(logger, "info");
    mockedFetch.mockImplementation(async (url) =>
      response(
        JSON.stringify(
          String(url).endsWith("/access_token")
            ? { access_token: "tok", expires_in: 0 }
            : [{ data: { children: [] } }],
        ),
      ),
    );

    const html = await readable({
      url: "https://www.reddit.com/r/cpp/comments/oae888/slug/",
      htmlDom: load(postHtmlFor("oae888")),
    });

    expect(html).toContain("top comment");
    expect(info).toHaveBeenCalledWith(
      "[Reddit] Read post oae888 from the crawled page",
    );
  });

  test("an answer without the comments is a stand-in when it's only a title", async () => {
    const info = vi.spyOn(logger, "info");
    const read = async (id: string, post: object, comments: object[] = []) => {
      const answer = [
        [{ kind: "t3", data: { title: "What now?", ...post } }],
        comments.map((data) => ({ kind: "t1", data })),
      ].map((children) => ({ data: { children } }));
      mockedFetch.mockImplementation(async (url) =>
        response(
          JSON.stringify(
            String(url).endsWith("/access_token")
              ? { access_token: "tok", expires_in: 0 }
              : answer,
          ),
        ),
      );
      const url = `https://www.reddit.com/r/AskReddit/comments/${id}/slug/`;
      return {
        content: await reddit.provideContent?.(url),
        fallback: await reddit.provideFallbackContent?.(url),
      };
    };

    expect(await read("oai001", { num_comments: 31 })).toEqual({
      content: null,
      fallback: { html: "<p>What now?</p>", pageWasRead: true },
    });
    expect(info).toHaveBeenLastCalledWith(
      "[Reddit] Read only the title of post oai001 from the Reddit API",
    );
    // Nobody commented, so the title is the whole post.
    expect(await read("oai002", { num_comments: 0 })).toEqual({
      content: "<p>What now?</p>",
      fallback: null,
    });
    // A picture, a body or a comment is content in itself.
    for (const [id, post, comments, text] of [
      ["oai003", { url: "https://i.redd.it/a.jpg" }, [], "i.redd.it/a.jpg"],
      ["oai004", { selftext_html: "&lt;p&gt;Body&lt;/p&gt;" }, [], "Body"],
      ["oai005", {}, [{ body: "Reply" }], "Reply"],
    ] as const) {
      expect(
        await read(id, { num_comments: 31, ...post }, [...comments]),
      ).toEqual({ content: expect.stringContaining(text), fallback: null });
    }
  });

  test("keeps a gallery's images in the order they're shown", async () => {
    const post = {
      title: "Trip",
      gallery_data: {
        items: ["b", "gif", "broken", "a"].map((media_id) => ({ media_id })),
      },
      media_metadata: {
        a: { s: { u: "https://preview.redd.it/a.jpg?width=640&amp;s=1" } },
        b: { s: { u: "https://preview.redd.it/b.jpg?width=640&amp;s=2" } },
        gif: { s: { gif: "https://i.redd.it/gif.gif" } },
        broken: {},
      },
    };
    mockedFetch.mockImplementation(async (url) =>
      response(
        JSON.stringify(
          String(url).endsWith("/access_token")
            ? { access_token: "tok", expires_in: 0 }
            : [{ data: { children: [{ kind: "t3", data: post }] } }],
        ),
      ),
    );

    const html = await readable({
      url: "https://www.reddit.com/gallery/oag555",
      htmlDom: load(""),
    });

    const $ = load(html ?? "");
    expect(
      $("img")
        .map((_, el) => $(el).attr("src"))
        .get(),
    ).toEqual([
      "https://preview.redd.it/b.jpg?width=640&s=2",
      "https://i.redd.it/gif.gif",
      "https://preview.redd.it/a.jpg?width=640&s=1",
    ]);
  });
});
