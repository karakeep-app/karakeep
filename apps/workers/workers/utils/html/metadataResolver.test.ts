import { describe, expect, it } from "vitest";

import {
  isDeepPathRedirectedToRoot,
  resolveMetadata,
} from "./metadataResolver";

function meta(fields: Record<string, string | null | undefined>) {
  return {
    title: null,
    description: null,
    image: null,
    logo: null,
    author: null,
    publisher: null,
    datePublished: null,
    dateModified: null,
    ...fields,
  };
}

describe("resolveMetadata", () => {
  it("returns render metadata untouched when there is no probe metadata", () => {
    const render = meta({ title: "Render Title" });
    expect(resolveMetadata(render, null, false)).toBe(render);
    expect(resolveMetadata(render, null, true)).toBe(render);
  });

  it("prefers render values and fills gaps from the probe on a healthy render", () => {
    const resolved = resolveMetadata(
      meta({ title: "Render Title", image: null }),
      meta({ title: "Probe Title", image: "https://example.com/probe.png" }),
      false,
    );
    expect(resolved.title).toBe("Render Title");
    expect(resolved.image).toBe("https://example.com/probe.png");
  });

  it("doesn't fill a field that the preferred side knows the page doesn't have", () => {
    const image = "https://example.com/some-icon.png";
    const imageless = { ...meta({}), absent: ["image"] };

    expect(resolveMetadata(imageless, meta({ image }), false).image).toBeNull();
    expect(resolveMetadata(meta({ image }), imageless, true).image).toBeNull();
    // It's only about gaps: an image that the preferred side has is kept.
    expect(resolveMetadata(meta({ image }), imageless, false).image).toBe(
      image,
    );
    expect(resolveMetadata(imageless, meta({ image }), true).image).toBe(image);
  });

  it("prefers probe values and fills gaps from the render on a blocked render", () => {
    const resolved = resolveMetadata(
      meta({ title: "Just a moment...", author: "Render Author" }),
      meta({ title: "Probe Title", author: null }),
      true,
    );
    expect(resolved.title).toBe("Probe Title");
    expect(resolved.author).toBe("Render Author");
  });

  it("treats empty strings as missing", () => {
    const resolved = resolveMetadata(
      meta({ title: "", description: "" }),
      meta({ title: "Probe Title" }),
      false,
    );
    expect(resolved.title).toBe("Probe Title");
    expect(resolved.description).toBeNull();
  });

  it("preserves extra fields from the render metadata", () => {
    const resolved = resolveMetadata(
      meta({ title: "Render Title", lang: "en" }),
      meta({ title: "Probe Title" }),
      false,
    );
    expect(resolved.lang).toBe("en");
  });

  it("discards blocked render metadata when discardRender is true and keeps only probe fields", () => {
    const resolvedWithProbe = resolveMetadata(
      meta({
        title: "Before you continue to YouTube",
        description: "Cookie consent copy",
        image: "https://consent.youtube.com/logo.png",
        author: "Blocked Author",
      }),
      meta({
        title: "MrBeast",
        description: "Channel description",
        image: "https://yt3.ggpht.com/banner.jpg",
      }),
      true,
      { discardRender: true },
    );
    expect(resolvedWithProbe).toEqual(
      meta({
        title: "MrBeast",
        description: "Channel description",
        image: "https://yt3.ggpht.com/banner.jpg",
      }),
    );

    const resolvedWithoutProbe = resolveMetadata(
      meta({
        title: "Just a moment...",
        description: "Performing security verification",
        publisher: "Cloudflare",
      }),
      null,
      true,
      { discardRender: true },
    );
    expect(resolvedWithoutProbe).toEqual(meta({}));
  });

  it("does not mutate its inputs", () => {
    const render = meta({ title: null });
    const probe = meta({ title: "Probe Title" });
    resolveMetadata(render, probe, false);
    expect(render.title).toBeNull();
    expect(probe.title).toBe("Probe Title");
  });
});

describe("isDeepPathRedirectedToRoot", () => {
  it("detects deep-path redirects back to the bare root of the same host", () => {
    expect(
      isDeepPathRedirectedToRoot(
        "https://chatgpt.com/share/abc-123",
        "https://chatgpt.com/",
      ),
    ).toBe(true);
    expect(
      isDeepPathRedirectedToRoot(
        "https://m.example.com/posts/42",
        "https://www.example.com/",
      ),
    ).toBe(true);
  });

  it("ignores non-root targets, query-bearing roots, root requests, and cross-host redirects", () => {
    expect(
      isDeepPathRedirectedToRoot(
        "https://example.com/",
        "https://example.com/",
      ),
    ).toBe(false);
    expect(
      isDeepPathRedirectedToRoot(
        "https://example.com/post/1",
        "https://example.com/post/1-renamed",
      ),
    ).toBe(false);
    expect(
      isDeepPathRedirectedToRoot(
        "https://example.com/search/foo",
        "https://example.com/?q=foo",
      ),
    ).toBe(false);
    expect(
      isDeepPathRedirectedToRoot(
        "https://example.com/posts/42",
        "https://example.com/#/posts/42",
      ),
    ).toBe(false);
    expect(
      isDeepPathRedirectedToRoot(
        "https://short.example/xyz",
        "https://destination.example/",
      ),
    ).toBe(false);
  });
});
