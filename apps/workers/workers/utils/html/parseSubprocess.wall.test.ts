import { describe, expect, test } from "vitest";

import { runParseSubprocess } from "./parseSubprocess";

// Runs the real parse script. Only wall URLs that name no fetchable post are
// used, so nothing here touches the network.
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
      const output = await runParseSubprocess(
        WALL_HTML,
        url,
        "wall-test",
        new AbortController().signal,
        { httpProxy: undefined, httpsProxy: undefined, noProxy: undefined },
      );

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
