import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { runParseSubprocess } from "./parseSubprocess";

// Runs the real parse script. The pages either hold the post or name none that
// could be fetched, so nothing here touches the network.
beforeEach(() => {
  vi.stubEnv("REDDIT_CLIENT_ID", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const parse = (html: string, url: string) =>
  runParseSubprocess(html, url, "reddit-test", new AbortController().signal, {
    httpProxy: undefined,
    httpsProxy: undefined,
    noProxy: undefined,
  });

const WALL_HTML = `<html><head><title>Log in to Reddit</title>
  <meta property="og:description" content="Log in to join the conversation">
  </head><body><h1>Log in</h1>
  <p>Join Reddit to see this content. You must log in to continue viewing.</p>
  </body></html>`;

describe("parsing a Reddit login wall", () => {
  test.each([
    ["no dest", "https://www.reddit.com/login/?reason=tacfl"],
    [
      "an off-site dest",
      "https://www.reddit.com/login/?dest=https%3A%2F%2Fevil.example%2Fcomments%2Fabc123%2F",
    ],
  ])(
    "with %s reads nothing from the wall",
    async (_name, url) => {
      const output = await parse(WALL_HTML, url);

      expect(output.readableContent).toBeNull();
      expect(output.contentProvidedByAdapter).toBe(false);
      expect(output.contentIsFallback).toBe(false);
      expect(output.metadata.title).toBeNull();
      expect(output.metadata.description).toBeNull();
      expect(JSON.stringify(output)).not.toContain("Join Reddit");
    },
    60_000,
  );
});

test("a post served without its comments only has its title to stand in", async () => {
  const output = await parse(
    `<shreddit-post id="t3_abc123" post-title="What now?" comment-count="31"></shreddit-post>
     <img src="https://styles.redditmedia.com/t5_x/styles/communityIcon_y.png">`,
    "https://www.reddit.com/r/AskReddit/comments/abc123/what_now/",
  );

  expect(output).toMatchObject({
    metadata: { title: "What now?", image: null, absent: ["image"] },
    readableContent: { content: "<p>What now?</p>" },
    // The post was read, so a blocked render keeps its metadata, but this
    // mustn't replace content from an earlier crawl.
    contentProvidedByAdapter: true,
    contentIsFallback: true,
  });
}, 60_000);
