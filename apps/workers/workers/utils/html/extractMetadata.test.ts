import { describe, expect, it } from "vitest";

import { extractMetadata } from "./extractMetadata";

describe("extractMetadata", () => {
  it("picks the largest favicon", async () => {
    const meta = await extractMetadata(
      `
        <html>
          <head>
            <link rel="icon" href="/icon-64.png" sizes="64x64">
            <link rel="apple-touch-icon" href="/icon-256.png" sizes="256x256">
          </head>
        </html>
      `,
      "https://example.com/articles/one",
    );

    expect(meta.logo).toBe("https://example.com/icon-256.png");
  });

  it("ignores inlined and preprocessed about:blank icons when picking the largest favicon", async () => {
    const meta = await extractMetadata(
      `
        <html>
          <head>
            <link rel="icon" href="about:blank" sizes="256x256">
            <link rel="icon" href="data:image/png;base64,AAAA" sizes="192x192">
            <link rel="icon" href="/favicon-32.png" sizes="32x32">
          </head>
        </html>
      `,
      "https://example.com/articles/one",
    );

    expect(meta.logo).toBe("https://example.com/favicon-32.png");
  });

  it("prefers the video's publish date over nested comment dates in JSON-LD", async () => {
    const meta = await extractMetadata(
      `
        <html>
          <head>
            <meta itemprop="datePublished" content="2009-10-24T23:57:33-07:00" />
            <script type="application/ld+json">
              {
                "@context": "https://schema.org",
                "@type": "VideoObject",
                "comment": [
                  {
                    "@type": "Comment",
                    "dateCreated": "2026-11-28T02:48:55-08:00",
                    "text": "Recent comment"
                  }
                ]
              }
            </script>
          </head>
          <body></body>
        </html>
      `,
      "https://www.youtube.com/watch?v=example",
    );

    expect(meta.datePublished).toBe("2009-10-25T06:57:33.000Z");
  });

  it("tries the generic rules after a site's, unless one returns null", async () => {
    const extractImage = async (found: string | null | undefined) => {
      const { image, absent } = await extractMetadata(
        `<meta property="og:image" content="https://example.com/generic.png">`,
        "https://example.com/articles/one",
        [{ image: [() => found] }],
      );
      return { image, absent };
    };

    expect(await extractImage("/own.png")).toEqual({
      image: "https://example.com/own.png",
      absent: [],
    });
    for (const nothing of [undefined, ""]) {
      expect(await extractImage(nothing)).toEqual({
        image: "https://example.com/generic.png",
        absent: [],
      });
    }
    expect(await extractImage(null)).toEqual({
      image: null,
      absent: ["image"],
    });
  });
});
