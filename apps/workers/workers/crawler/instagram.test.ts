import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";

import { Response as NodeFetchResponse } from "node-fetch";

vi.mock("execa", () => ({ execa: vi.fn() }));
vi.mock("../../network", () => ({ fetchWithProxy: vi.fn() }));
vi.mock("@karakeep/shared-server/inference", () => ({
  InferenceClientFactory: { build: vi.fn() },
}));

import { execa } from "execa";
import { fetchWithProxy } from "../../network";

import serverConfig from "@karakeep/shared/config";
import { InferenceClientFactory } from "@karakeep/shared-server/inference";

import {
  byPlaylistIndex,
  composeInstagramHtml,
  extractInstagramContent,
  extractionStatus,
  instagramMarker,
  isInstagramUrl,
  parseInstagramDump,
  parseVtt,
  privateYtDlpArgs,
  transcribeInstagramAudio,
  videoByteLimit,
} from "./instagram";
import { InstagramTransientError } from "./instagramPage";

/** The top-level config is typed read-only; the tests still need to vary it. */
function setMaxAssetSizeMb(mb: number) {
  (serverConfig as unknown as { maxAssetSizeMb: number }).maxAssetSizeMb = mb;
}

/** Point InferenceClientFactory at a stub whose transcribeAudio we control. */
function stubTranscriber(impl: (file: string) => Promise<string | null>) {
  const transcribeAudio = vi.fn((_audio: Uint8Array, filename: string) =>
    impl(filename),
  );
  vi.mocked(InferenceClientFactory.build).mockReturnValue({
    transcribeAudio,
  } as unknown as ReturnType<typeof InferenceClientFactory.build>);
  return transcribeAudio;
}

/** Make the mocked yt-dlp drop `files` into the -o directory, then succeed. */
function ytDlpWrites(files: Record<string, string>) {
  vi.mocked(execa).mockImplementation((async (
    _file: string,
    args: string[],
  ) => {
    const outBase = args[args.indexOf("-o") + 1];
    for (const [name, body] of Object.entries(files)) {
      await writeFile(join(dirname(outBase), name), body);
    }
  }) as unknown as typeof execa);
}

describe("isInstagramUrl", () => {
  it("accepts post, reel, reels and tv URLs", () => {
    expect(isInstagramUrl("https://www.instagram.com/p/ABC123/")).toBe(true);
    expect(isInstagramUrl("https://instagram.com/reel/ABC123/")).toBe(true);
    expect(isInstagramUrl("https://www.instagram.com/reels/ABC123")).toBe(true);
    expect(isInstagramUrl("https://www.instagram.com/tv/ABC123/")).toBe(true);
  });

  it("rejects profile, non-instagram and lookalike hosts", () => {
    expect(isInstagramUrl("https://www.instagram.com/someuser/")).toBe(false);
    expect(isInstagramUrl("https://example.com/p/ABC123/")).toBe(false);
    expect(isInstagramUrl("https://instagram.com.evil.com/p/ABC123/")).toBe(
      false,
    );
    expect(isInstagramUrl("not a url")).toBe(false);
  });
});

describe("parseVtt", () => {
  it("extracts spoken text, dropping timestamps and duplicates", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:00.000 --> 00:00:02.000",
      "hello world",
      "",
      "00:00:02.000 --> 00:00:04.000",
      "hello world",
      "",
      "00:00:04.000 --> 00:00:06.000",
      "second line",
      "",
    ].join("\n");
    expect(parseVtt(vtt)).toBe("hello world second line");
  });

  it("returns empty string for headerless or empty input", () => {
    expect(parseVtt("")).toBe("");
    expect(parseVtt("WEBVTT\n\n")).toBe("");
  });

  it("drops header metadata that yt-dlp writes above the first cue", () => {
    const vtt = [
      "WEBVTT",
      "Kind: captions",
      "Language: en-US",
      "X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000",
      "",
      "00:00:00.000 --> 00:00:02.000",
      "spoken words",
      "",
    ].join("\n");
    expect(parseVtt(vtt)).toBe("spoken words");
  });

  it("drops non-numeric cue identifiers and comment blocks", () => {
    const vtt = [
      "WEBVTT",
      "",
      "NOTE this file was machine generated",
      "",
      "intro",
      "00:00:00.000 --> 00:00:02.000",
      "spoken words",
      "",
      "cue-2",
      "00:00:02.000 --> 00:00:04.000",
      "more words",
      "",
    ].join("\n");
    expect(parseVtt(vtt)).toBe("spoken words more words");
  });
});

describe("composeInstagramHtml", () => {
  it("renders caption, transcript and footer, escaping HTML", () => {
    const html = composeInstagramHtml({
      caption: "hi <b>there</b>",
      transcript: "spoken words",
      author: "someuser",
      date: "20260706",
    });
    expect(html).toContain("hi &lt;b&gt;there&lt;/b&gt;");
    expect(html).toContain("<h2>Transcript</h2>");
    expect(html).toContain("spoken words");
    expect(html).toContain("someuser");
    expect(html).toContain("20260706");
  });

  it("omits the transcript section when there is no transcript", () => {
    const html = composeInstagramHtml({
      caption: "just a caption",
      transcript: "",
      author: null,
      date: null,
    });
    expect(html).toContain("just a caption");
    expect(html).not.toContain("<h2>Transcript</h2>");
  });
});

describe("parseInstagramDump", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ig-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns null when there is no info.json", async () => {
    expect(await parseInstagramDump(dir)).toBeNull();
  });

  it("maps info.json fields and folds in the transcript", async () => {
    await writeFile(
      join(dir, "ig.info.json"),
      JSON.stringify({
        description: "my caption",
        uploader: "someuser",
        upload_date: "20260706",
      }),
    );
    await writeFile(
      join(dir, "ig.en.vtt"),
      "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhello\n",
    );
    expect(await parseInstagramDump(dir)).toEqual({
      caption: "my caption",
      transcript: "hello",
      author: "someuser",
      date: "20260706",
    });
  });
});

describe("extractInstagramContent (yt-dlp fallback)", () => {
  const proxy = {
    httpProxy: undefined,
    httpsProxy: undefined,
    noProxy: undefined,
  };
  const signal = new AbortController().signal;

  beforeEach(() => {
    vi.mocked(execa).mockReset();
    // No page data reachable: every case below must go through yt-dlp.
    vi.mocked(fetchWithProxy).mockReset();
    vi.mocked(fetchWithProxy).mockRejectedValue(new Error("offline"));
  });

  it("parses the dump even when yt-dlp exits non-zero", async () => {
    // Image-only carousels error per item ("No video formats found") and a
    // read-only cookie mount fails the cookie-jar save — in both cases yt-dlp
    // exits non-zero yet still wrote a usable info.json. The caption must
    // survive rather than being discarded with the exit code.
    vi.mocked(execa).mockImplementation((async (
      _file: string,
      args: string[],
    ) => {
      const outBase = args[args.indexOf("-o") + 1];
      await writeFile(
        join(dirname(outBase), "ig.info.json"),
        JSON.stringify({
          description: "carousel caption",
          uploader: "someuser",
          upload_date: "20260706",
        }),
      );
      throw new Error("Command failed with exit code 1");
    }) as unknown as typeof execa);

    expect(
      await extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({
      caption: "carousel caption",
      transcript: "",
      author: "someuser",
      date: "20260706",
    });
  });

  it("returns null when yt-dlp fails and left no dump behind", async () => {
    vi.mocked(execa).mockRejectedValue(new Error("network unreachable"));
    expect(
      await extractInstagramContent(
        "https://www.instagram.com/reel/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toBeNull();
  });

  it("refuses non-http(s) URLs without invoking yt-dlp", async () => {
    expect(
      await extractInstagramContent(
        "file:///etc/passwd",
        "job1",
        proxy,
        signal,
      ),
    ).toBeNull();
    expect(execa).not.toHaveBeenCalled();
  });
});

describe("transcribeInstagramAudio", () => {
  const proxy = {
    httpProxy: undefined,
    httpsProxy: undefined,
    noProxy: undefined,
  };
  const signal = new AbortController().signal;

  beforeEach(() => {
    vi.mocked(execa).mockReset();
    vi.mocked(InferenceClientFactory.build).mockReset();
  });

  it("returns nothing when the post had no audio to download", async () => {
    // The image-only carousel case: yt-dlp matches no audio format, writes no
    // file, and the transcriber must never be called (it costs money per call).
    const transcribe = stubTranscriber(async () => "should not happen");
    ytDlpWrites({});
    expect(
      await transcribeInstagramAudio(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({ transcript: "", transcribed: 0 });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("transcribes a single track", async () => {
    stubTranscriber(async () => "spoken words");
    ytDlpWrites({ "NA-ABC123.mp3": "audio" });
    expect(
      await transcribeInstagramAudio(
        "https://www.instagram.com/reel/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({ transcript: "spoken words", transcribed: 1 });
  });

  it("joins tracks of a mixed carousel in item order", async () => {
    // A carousel can hold several videos. They must be concatenated in the
    // order they appear in the post, which is what the playlist_index prefix
    // in the output template gives us once the filenames are sorted.
    stubTranscriber(async (f) => `text of ${f}`);
    ytDlpWrites({
      "2-B.mp3": "audio",
      "10-C.mp3": "audio",
      "1-A.mp3": "audio",
    });
    expect(
      await transcribeInstagramAudio(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({
      transcript: "text of 1-A.mp3\n\ntext of 2-B.mp3\n\ntext of 10-C.mp3",
      transcribed: 3,
    });
  });

  it("keeps the other tracks when one fails to transcribe", async () => {
    stubTranscriber(async (f) => {
      if (f.startsWith("2-")) {
        throw new Error("rate limited");
      }
      return `text of ${f}`;
    });
    ytDlpWrites({ "1-A.mp3": "audio", "2-B.mp3": "audio" });
    expect(
      await transcribeInstagramAudio(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({ transcript: "text of 1-A.mp3", transcribed: 1 });
  });

  it("still transcribes what downloaded when yt-dlp exits non-zero", async () => {
    // A mixed carousel always exits non-zero: the image items match no audio
    // format. The videos that did download must not be thrown away with it.
    stubTranscriber(async () => "spoken words");
    vi.mocked(execa).mockImplementation((async (
      _file: string,
      args: string[],
    ) => {
      const outBase = args[args.indexOf("-o") + 1];
      await writeFile(join(dirname(outBase), "1-A.mp3"), "audio");
      throw new Error("Command failed with exit code 1");
    }) as unknown as typeof execa);
    expect(
      await transcribeInstagramAudio(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({ transcript: "spoken words", transcribed: 1 });
  });

  it("skips transcription when no inference client is configured", async () => {
    vi.mocked(InferenceClientFactory.build).mockReturnValue(null);
    ytDlpWrites({ "1-A.mp3": "audio" });
    expect(
      await transcribeInstagramAudio(
        "https://www.instagram.com/reel/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({ transcript: "", transcribed: 0 });
    // No point paying for the download either.
    expect(execa).not.toHaveBeenCalled();
  });

  it("caps how long a track may be", async () => {
    stubTranscriber(async () => "spoken words");
    ytDlpWrites({});
    await transcribeInstagramAudio(
      "https://www.instagram.com/reel/ABC123/",
      "job1",
      proxy,
      signal,
    );
    const args = vi.mocked(execa).mock.calls[0][1] as string[];
    expect(args).toContain("--match-filter");
    expect(args[args.indexOf("--match-filter") + 1]).toBe(
      `duration < ${serverConfig.crawler.instagramTranscribeMaxDurationSec}`,
    );
    // The metadata pass pins --no-playlist; this one must not, or the videos
    // inside a carousel are unreachable.
    expect(args).not.toContain("--no-playlist");
  });
});

/** A page carrying one carousel: an image with alt text, a video, a bare image. */
function carouselHtml(): string {
  const payload = {
    items: [
      {
        code: "ABC123",
        media_type: 8,
        taken_at: 1787181237,
        caption: { text: "carousel caption" },
        user: { username: "someuser", full_name: "Some User" },
        image_versions2: { candidates: [{ url: "https://cdn/cover.jpg" }] },
        carousel_media: [
          {
            code: "ABC123",
            media_type: 1,
            accessibility_caption:
              "Photo by Some User on August 19, 2026. May be an image of text",
            image_versions2: { candidates: [{ url: "https://cdn/1.jpg" }] },
          },
          {
            code: "ABC123",
            media_type: 2,
            image_versions2: { candidates: [{ url: "https://cdn/2.jpg" }] },
            video_versions: [{ url: "https://cdn/2.mp4" }],
          },
          {
            code: "ABC123",
            media_type: 1,
            image_versions2: { candidates: [{ url: "https://cdn/3.jpg" }] },
          },
        ],
      },
    ],
  };
  return `<html><script type="application/json" data-sjs>${JSON.stringify(payload)}</script></html>`;
}

/** A carousel with two images, both carrying alt text, and no video. */
function twoImageCarouselWithAltTextHtml(): string {
  const payload = {
    items: [
      {
        code: "ABC123",
        media_type: 8,
        taken_at: 1787181237,
        caption: { text: "carousel caption" },
        user: { username: "someuser", full_name: "Some User" },
        image_versions2: { candidates: [{ url: "https://cdn/cover.jpg" }] },
        carousel_media: [
          {
            code: "ABC123",
            media_type: 1,
            accessibility_caption:
              "Photo by Some User on August 19, 2026. first alt text",
            image_versions2: { candidates: [{ url: "https://cdn/1.jpg" }] },
          },
          {
            code: "ABC123",
            media_type: 1,
            accessibility_caption:
              "Photo by Some User on August 19, 2026. second alt text",
            image_versions2: { candidates: [{ url: "https://cdn/2.jpg" }] },
          },
        ],
      },
    ],
  };
  return `<html><script type="application/json" data-sjs>${JSON.stringify(payload)}</script></html>`;
}

/** A carousel with two images and no video; the second carries no alt text. */
function imageOnlyCarouselHtml(): string {
  const payload = {
    items: [
      {
        code: "ABC123",
        media_type: 8,
        taken_at: 1787181237,
        caption: { text: "carousel caption" },
        user: { username: "someuser", full_name: "Some User" },
        image_versions2: { candidates: [{ url: "https://cdn/cover.jpg" }] },
        carousel_media: [
          {
            code: "ABC123",
            media_type: 1,
            accessibility_caption:
              "Photo by Some User on August 19, 2026. first alt text",
            image_versions2: { candidates: [{ url: "https://cdn/1.jpg" }] },
          },
          {
            code: "ABC123",
            media_type: 1,
            image_versions2: { candidates: [{ url: "https://cdn/2.jpg" }] },
          },
        ],
      },
    ],
  };
  return `<html><script type="application/json" data-sjs>${JSON.stringify(payload)}</script></html>`;
}

/** A carousel with two videos and no images, for partial-recovery tests. */
function twoVideoCarouselHtml(): string {
  const payload = {
    items: [
      {
        code: "ABC123",
        media_type: 8,
        taken_at: 1787181237,
        caption: { text: "carousel caption" },
        user: { username: "someuser", full_name: "Some User" },
        image_versions2: { candidates: [{ url: "https://cdn/cover.jpg" }] },
        carousel_media: [
          {
            code: "ABC123",
            media_type: 2,
            image_versions2: { candidates: [{ url: "https://cdn/2.jpg" }] },
            video_versions: [{ url: "https://cdn/2.mp4" }],
          },
          {
            code: "ABC123",
            media_type: 2,
            image_versions2: { candidates: [{ url: "https://cdn/3.jpg" }] },
            video_versions: [{ url: "https://cdn/3.mp4" }],
          },
        ],
      },
    ],
  };
  return `<html><script type="application/json" data-sjs>${JSON.stringify(payload)}</script></html>`;
}

/** Route the mocked fetch: the post page, CDN images, CDN video. */
function servePage(html: string) {
  vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
    if (url.startsWith("https://www.instagram.com/")) {
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.endsWith(".jpg")) {
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    if (url.endsWith(".mp4")) {
      return new Response(new Uint8Array([9, 9, 9]), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as unknown as typeof fetchWithProxy);
}

describe("byPlaylistIndex", () => {
  it("orders by the numeric playlist prefix, not lexicographically", () => {
    expect(
      ["10-C.mp3", "2-B.mp3", "1-A.mp3", "11-D.mp3"].sort(byPlaylistIndex),
    ).toEqual(["1-A.mp3", "2-B.mp3", "10-C.mp3", "11-D.mp3"]);
  });

  it("falls back to string order for names without a numeric prefix", () => {
    // A standalone reel has playlist_index "NA".
    expect(["NA-b.mp3", "NA-a.mp3"].sort(byPlaylistIndex)).toEqual([
      "NA-a.mp3",
      "NA-b.mp3",
    ]);
  });
});

describe("videoByteLimit", () => {
  const saved = serverConfig.crawler.maxVideoDownloadSize;
  afterEach(() => {
    serverConfig.crawler.maxVideoDownloadSize = saved;
  });

  it("converts the configured megabytes to bytes", () => {
    serverConfig.crawler.maxVideoDownloadSize = 2;
    expect(videoByteLimit()).toBe(2 * 1024 * 1024);
  });

  it("treats the documented -1 as no limit", () => {
    serverConfig.crawler.maxVideoDownloadSize = -1;
    expect(videoByteLimit()).toBe(Infinity);
  });
});

describe("extractInstagramContent (page)", () => {
  const proxy = {
    httpProxy: undefined,
    httpsProxy: undefined,
    noProxy: undefined,
  };
  const signal = new AbortController().signal;
  const saved = { ...serverConfig.crawler };

  beforeEach(() => {
    vi.mocked(execa).mockReset();
    vi.mocked(fetchWithProxy).mockReset();
    vi.mocked(InferenceClientFactory.build).mockReset();
    vi.mocked(InferenceClientFactory.build).mockReturnValue(null);
    serverConfig.crawler.instagramTranscribe = false;
    serverConfig.crawler.instagramDescribeImages = false;
  });

  afterEach(() => {
    Object.assign(serverConfig.crawler, saved);
  });

  it("reads caption, author, date and image alt text without yt-dlp", async () => {
    servePage(carouselHtml());
    expect(
      await extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toEqual({
      caption: "carousel caption",
      transcript: "",
      images: ["May be an image of text", ""],
      author: "Some User",
      date: "20260819",
      stats: {
        path: "page",
        images: { expected: 2, got: 2 },
        videos: { expected: 1, got: 0 },
      },
    });
    expect(execa).not.toHaveBeenCalled();
  });

  it("appends OCR text to each image when image description is on", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    const inferFromImage = vi.fn(async (_p: string, ct: string) => ({
      response: `text in ${ct}`,
      totalTokens: 1,
    }));
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      inferFromImage,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.images).toEqual([
      "May be an image of text — text in image/jpeg",
      "text in image/jpeg",
    ]);
    // Only the two images were sent to the model, never the video poster.
    expect(inferFromImage).toHaveBeenCalledTimes(2);
  });

  it("caps the number of images sent to the model", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    serverConfig.crawler.instagramMaxImages = 1;
    const inferFromImage = vi.fn(async () => ({
      response: "ocr",
      totalTokens: 1,
    }));
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      inferFromImage,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(inferFromImage).toHaveBeenCalledTimes(1);
    // The alt text of the image past the cap is still kept.
    expect(content?.images).toEqual(["May be an image of text — ocr", ""]);
  });

  it("sends images at the configured OCR detail", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    serverConfig.crawler.instagramOcrDetail = "high";
    const inferFromImage = vi.fn(
      async (
        _prompt: string,
        _contentType: string,
        _image: string,
        _opts: { imageDetail?: string },
      ) => ({
        response: "ocr",
        totalTokens: 1,
      }),
    );
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      inferFromImage,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(inferFromImage.mock.calls[0][3]).toMatchObject({
      imageDetail: "high",
    });
  });

  it("transcribes the videos in the post through ffmpeg, not yt-dlp", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    const transcribeAudio = vi.fn(async () => "spoken words");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    vi.mocked(execa).mockImplementation((async (
      file: string,
      args: string[],
    ) => {
      expect(file).toBe("ffmpeg");
      await writeFile(args[args.length - 1], "mp3");
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.transcript).toBe("spoken words");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 1 });
    expect(execa).toHaveBeenCalledTimes(1);
    const args = vi.mocked(execa).mock.calls[0][1] as string[];
    expect(args[args.indexOf("-t") + 1]).toBe(
      String(serverConfig.crawler.instagramTranscribeMaxDurationSec),
    );
  });

  it("falls back to yt-dlp audio when the direct video has no audio stream", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    const transcribeAudio = vi.fn(async () => "from dash audio");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    vi.mocked(execa).mockImplementation((async (
      file: string,
      args: string[],
    ) => {
      if (file === "ffmpeg") {
        throw new Error(
          "Command failed with exit code 1: ffmpeg ...\nOutput file #0 does not contain any stream",
        );
      }
      // yt-dlp audio pass: drop one mp3 into -o's directory
      const outBase = args[args.indexOf("-o") + 1];
      await writeFile(join(dirname(outBase), "NA-ABC123.mp3"), "audio");
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.transcript).toBe("from dash audio");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 1 });
    const files = vi.mocked(execa).mock.calls.map((c) => c[0]);
    expect(files).toEqual(["ffmpeg", "yt-dlp"]);
  });

  it("does not run the yt-dlp audio fallback when transcription is off", async () => {
    serverConfig.crawler.instagramTranscribe = false;
    const transcribeAudio = vi.fn(async () => "should not happen");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(execa).not.toHaveBeenCalled();
    expect(content?.transcript).toBe("");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 0 });
  });

  it("marks the post partial when the fallback recovers fewer tracks than videos", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    const transcribeAudio = vi.fn(async () => "from dash audio");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(twoVideoCarouselHtml());
    vi.mocked(execa).mockImplementation((async (
      file: string,
      args: string[],
    ) => {
      if (file === "ffmpeg") {
        throw new Error(
          "Command failed with exit code 1: ffmpeg ...\nOutput file #0 does not contain any stream",
        );
      }
      // yt-dlp only recovers one of the two tracks.
      const outBase = args[args.indexOf("-o") + 1];
      await writeFile(join(dirname(outBase), "1-A.mp3"), "audio");
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.stats?.videos).toEqual({ expected: 2, got: 1 });
    expect(extractionStatus(content!.stats!)).toBe("partial");
  });

  it("keeps caption and partial images when the job is aborted mid-way", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    const controller = new AbortController();
    let calls = 0;
    const inferFromImage = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        controller.abort();
        return { response: "first", totalTokens: 1 };
      }
      throw new Error("should not be called after abort");
    });
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      inferFromImage,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      controller.signal,
    );
    expect(content?.caption).toBe("carousel caption");
    expect(content?.images).toEqual(["May be an image of text — first", ""]);
    expect(content?.stats?.images).toEqual({ expected: 2, got: 1 });
    expect(execa).not.toHaveBeenCalled(); // no yt-dlp fallback after an abort
  });

  it("keeps alt text for images it never got to OCR after an abort", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    const controller = new AbortController();
    let calls = 0;
    const inferFromImage = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        controller.abort();
        return { response: "first", totalTokens: 1 };
      }
      throw new Error("should not be called after abort");
    });
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      inferFromImage,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(twoImageCarouselWithAltTextHtml());
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      controller.signal,
    );
    expect(content?.images).toEqual([
      "first alt text — first",
      "second alt text",
    ]);
    // The second image's alt text is kept, but nothing was processed for it.
    expect(content?.stats?.images).toEqual({ expected: 2, got: 1 });
  });

  it("does not retry via yt-dlp audio when the job is aborted mid-transcription", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    const transcribeAudio = vi.fn(async () => "should not be reached");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    const controller = new AbortController();
    vi.mocked(execa).mockImplementation((async (file: string) => {
      if (file === "ffmpeg") {
        controller.abort();
        throw new Error("aborted mid-transcription");
      }
      throw new Error(`unexpected execa call: ${file}`);
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      controller.signal,
    );
    expect(execa).toHaveBeenCalledTimes(1); // ffmpeg only, never yt-dlp
    expect(content?.caption).toBe("carousel caption");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 0 });
  });

  it("falls back to yt-dlp when the page carries no post data", async () => {
    servePage("<html><body>log in to continue</body></html>");
    vi.mocked(execa).mockImplementation((async (
      _file: string,
      args: string[],
    ) => {
      const outBase = args[args.indexOf("-o") + 1];
      await writeFile(
        join(dirname(outBase), "ig.info.json"),
        JSON.stringify({ description: "from yt-dlp" }),
      );
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.caption).toBe("from yt-dlp");
    expect(content?.images).toBeUndefined();
  });

  it("skips a video whose Content-Length exceeds the download limit without reading it", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    serverConfig.crawler.maxVideoDownloadSize = 1; // MB
    const transcribeAudio = vi.fn(async () => "x");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    let bodyRead = false;
    vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
      if (url.startsWith("https://www.instagram.com/"))
        return new Response(carouselHtml(), { status: 200 });
      if (url.endsWith(".mp4")) {
        // Mirror production: fetchWithProxy is backed by node-fetch v3, whose
        // Response.body is a Node Readable, not a Web ReadableStream.
        const nodeStream = new Readable({
          read() {
            bodyRead = true;
          },
        });
        return new NodeFetchResponse(nodeStream, {
          status: 200,
          headers: { "content-length": String(5 * 1024 * 1024) },
        });
      }
      return new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as unknown as typeof fetchWithProxy);
    vi.mocked(execa).mockResolvedValue(undefined as never);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(bodyRead).toBe(false);
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 0 });
  });

  it("downloads and transcribes a video when the size limit is disabled with -1", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    serverConfig.crawler.maxVideoDownloadSize = -1;
    const transcribeAudio = vi.fn(async () => "spoken words");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
      if (url.startsWith("https://www.instagram.com/"))
        return new Response(carouselHtml(), { status: 200 });
      if (url.endsWith(".mp4")) {
        return new NodeFetchResponse(Readable.from([Buffer.from("abc")]), {
          status: 200,
          headers: { "content-length": "3" },
        });
      }
      return new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as unknown as typeof fetchWithProxy);
    vi.mocked(execa).mockImplementation((async (
      _file: string,
      args: string[],
    ) => {
      await writeFile(args[args.length - 1], "mp3");
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.transcript).toBe("spoken words");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 1 });
  });

  it("does not buffer an image past the asset size cap, keeping its alt text", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    const savedMax = serverConfig.maxAssetSizeMb;
    setMaxAssetSizeMb(1);
    try {
      const inferFromImage = vi.fn(async () => ({
        response: "ocr text",
        totalTokens: 1,
      }));
      vi.mocked(InferenceClientFactory.build).mockReturnValue({
        inferFromImage,
      } as unknown as ReturnType<typeof InferenceClientFactory.build>);
      let bodyRead = false;
      vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
        if (url.startsWith("https://www.instagram.com/"))
          return new Response(carouselHtml(), { status: 200 });
        // Every image claims to be far over the cap.
        const nodeStream = new Readable({
          read() {
            bodyRead = true;
          },
        });
        return new NodeFetchResponse(nodeStream, {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(5 * 1024 * 1024),
          },
        });
      }) as unknown as typeof fetchWithProxy);
      const content = await extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      );
      expect(bodyRead).toBe(false);
      expect(inferFromImage).not.toHaveBeenCalled();
      // Alt text still comes through; only the OCR is skipped.
      expect(content?.images?.[0]).toBe("May be an image of text");
      expect(content?.stats?.images.got).toBe(0);
    } finally {
      setMaxAssetSizeMb(savedMax);
    }
  });

  it("stops reading an image whose body streams past the cap", async () => {
    serverConfig.crawler.instagramDescribeImages = true;
    const savedMax = serverConfig.maxAssetSizeMb;
    setMaxAssetSizeMb(1);
    try {
      const inferFromImage = vi.fn(async () => ({
        response: "ocr text",
        totalTokens: 1,
      }));
      vi.mocked(InferenceClientFactory.build).mockReturnValue({
        inferFromImage,
      } as unknown as ReturnType<typeof InferenceClientFactory.build>);
      let chunksServed = 0;
      vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
        if (url.startsWith("https://www.instagram.com/"))
          return new Response(carouselHtml(), { status: 200 });
        // No content-length, and a body that would go on forever.
        const chunk = Buffer.alloc(512 * 1024);
        const nodeStream = new Readable({
          read() {
            chunksServed += 1;
            this.push(chunk);
          },
        });
        return new NodeFetchResponse(nodeStream, {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }) as unknown as typeof fetchWithProxy);
      const content = await extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      );
      expect(inferFromImage).not.toHaveBeenCalled();
      // Two images in the carousel; each is cut off just past 1 MiB.
      expect(chunksServed).toBeLessThan(20);
      expect(content?.images?.[0]).toBe("May be an image of text");
    } finally {
      setMaxAssetSizeMb(savedMax);
    }
  });

  it("streams a node-fetch video body to disk and transcribes it through ffmpeg", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    const transcribeAudio = vi.fn(async () => "spoken words");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
      if (url.startsWith("https://www.instagram.com/"))
        return new Response(carouselHtml(), { status: 200 });
      if (url.endsWith(".mp4")) {
        // A real, small node-fetch Response body: a Node Readable.
        return new NodeFetchResponse(Readable.from([Buffer.from("abc")]), {
          status: 200,
          headers: { "content-length": "3" },
        });
      }
      return new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as unknown as typeof fetchWithProxy);
    vi.mocked(execa).mockImplementation((async (
      file: string,
      args: string[],
    ) => {
      expect(file).toBe("ffmpeg");
      expect(args[args.indexOf("-i") + 1]).toMatch(/0\.mp4$/);
      await writeFile(args[args.length - 1], "mp3");
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.transcript).toBe("spoken words");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 1 });
  });

  it("skips a video whose body streams past the limit and never runs ffmpeg", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    serverConfig.crawler.maxVideoDownloadSize = 1; // MB
    const transcribeAudio = vi.fn(async () => "x");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    vi.mocked(fetchWithProxy).mockImplementation((async (url: string) => {
      if (url.startsWith("https://www.instagram.com/"))
        return new Response(carouselHtml(), { status: 200 });
      if (url.endsWith(".mp4")) {
        // No content-length at all: only counting the bytes as they arrive
        // can stop this 2 MB body against the 1 MB cap.
        const chunk = Buffer.alloc(512 * 1024);
        return new NodeFetchResponse(
          Readable.from([chunk, chunk, chunk, chunk]),
          { status: 200 },
        );
      }
      return new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as unknown as typeof fetchWithProxy);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(execa).not.toHaveBeenCalled();
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 0 });
  });

  it("does not fall back to yt-dlp when ffmpeg fails for another reason", async () => {
    serverConfig.crawler.instagramTranscribe = true;
    const transcribeAudio = vi.fn(async () => "should not happen");
    vi.mocked(InferenceClientFactory.build).mockReturnValue({
      transcribeAudio,
    } as unknown as ReturnType<typeof InferenceClientFactory.build>);
    servePage(carouselHtml());
    vi.mocked(execa).mockImplementation((async (file: string) => {
      if (file === "ffmpeg") {
        throw new Error(
          "Command failed with exit code 1: ffmpeg ...\nInvalid data found when processing input",
        );
      }
      throw new Error(`unexpected execa call: ${file}`);
    }) as unknown as typeof execa);
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(vi.mocked(execa).mock.calls.map((c) => c[0])).toEqual(["ffmpeg"]);
    expect(content?.transcript).toBe("");
    expect(content?.stats?.videos).toEqual({ expected: 1, got: 0 });
  });

  it("counts an image with no alt text as processed when OCR is off", async () => {
    servePage(imageOnlyCarouselHtml());
    const content = await extractInstagramContent(
      "https://www.instagram.com/p/ABC123/",
      "job1",
      proxy,
      signal,
    );
    expect(content?.images).toEqual(["first alt text", ""]);
    expect(content?.stats).toEqual({
      path: "page",
      images: { expected: 2, got: 2 },
      videos: { expected: 0, got: 0 },
    });
    expect(extractionStatus(content!.stats!)).toBe("ok");
  });
});

describe("transient vs permanent Instagram failures", () => {
  const proxy = {
    httpProxy: undefined,
    httpsProxy: undefined,
    noProxy: undefined,
  };
  const signal = new AbortController().signal;
  beforeEach(() => {
    vi.mocked(execa).mockReset();
    vi.mocked(fetchWithProxy).mockReset();
  });

  it("throws InstagramTransientError on HTTP 429 from the page", async () => {
    vi.mocked(fetchWithProxy).mockResolvedValue(
      new Response("slow down", { status: 429 }) as never,
    );
    await expect(
      extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).rejects.toBeInstanceOf(InstagramTransientError);
    expect(execa).not.toHaveBeenCalled();
  });

  it("throws InstagramTransientError when yt-dlp reports an empty JSON answer", async () => {
    servePage("<html>shell</html>");
    vi.mocked(execa).mockRejectedValue(
      Object.assign(new Error("exit 1"), {
        stderr:
          "ERROR: [Instagram] X: Failed to parse JSON (caused by JSONDecodeError)",
      }),
    );
    await expect(
      extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).rejects.toBeInstanceOf(InstagramTransientError);
  });

  it("returns null (no retry) for a post that is not public", async () => {
    servePage("<html>shell</html>");
    vi.mocked(execa).mockRejectedValue(
      Object.assign(new Error("exit 1"), {
        stderr:
          "ERROR: [Instagram] X: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in.",
      }),
    );
    expect(
      await extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).toBeNull();
  });

  it("does not misclassify a transient failure that merely mentions 'private'", async () => {
    servePage("<html>shell</html>");
    vi.mocked(execa).mockRejectedValue(
      Object.assign(new Error("exit 1"), {
        stderr:
          "ERROR: [Instagram] X: Failed to parse JSON (private key rotated)",
      }),
    );
    await expect(
      extractInstagramContent(
        "https://www.instagram.com/p/ABC123/",
        "job1",
        proxy,
        signal,
      ),
    ).rejects.toBeInstanceOf(InstagramTransientError);
  });
});

describe("privateYtDlpArgs", () => {
  const saved = [...serverConfig.crawler.ytDlpArguments];
  let dir: string;
  let jar: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ig-cookies-"));
    jar = join(dir, "master.txt");
    await writeFile(jar, "# Netscape HTTP Cookie File\nsession");
  });

  afterEach(async () => {
    serverConfig.crawler.ytDlpArguments = saved;
    await rm(dir, { recursive: true, force: true });
  });

  it("points yt-dlp at a copy so the configured jar is never rewritten", async () => {
    serverConfig.crawler.ytDlpArguments = ["--cookies", jar, "--verbose"];
    const workDir = await mkdtemp(join(tmpdir(), "ig-work-"));
    try {
      const args = await privateYtDlpArgs(workDir);
      expect(args[0]).toBe("--cookies");
      expect(args[1]).not.toBe(jar);
      expect(dirname(args[1])).toBe(workDir);
      expect(args[2]).toBe("--verbose");
      expect(await readFile(args[1], "utf8")).toBe(await readFile(jar, "utf8"));
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("passes arguments through when there is no cookie jar", async () => {
    serverConfig.crawler.ytDlpArguments = ["--verbose"];
    expect(await privateYtDlpArgs(dir)).toEqual(["--verbose"]);
  });
});

describe("extraction stats", () => {
  it("marks a post partial when a video produced no transcript", () => {
    const stats = {
      path: "page" as const,
      images: { expected: 2, got: 2 },
      videos: { expected: 1, got: 0 },
    };
    expect(extractionStatus(stats)).toBe("partial");
    expect(instagramMarker(stats)).toBe(
      "<!-- karakeep-ig path=page images=2/2 videos=0/1 status=partial -->",
    );
  });

  it("is ok when everything expected was obtained", () => {
    expect(
      extractionStatus({
        path: "page",
        images: { expected: 0, got: 0 },
        videos: { expected: 1, got: 1 },
      }),
    ).toBe("ok");
  });

  it("does not count an image without text as obtained unless nothing was asked of it", () => {
    // Alt text present, OCR off: the image still 'got' its text. Nothing at all: not got.
    const html = composeInstagramHtml({
      caption: "c",
      transcript: "",
      images: ["alt", ""],
      author: null,
      date: null,
      stats: {
        path: "page",
        images: { expected: 2, got: 1 },
        videos: { expected: 0, got: 0 },
      },
    });
    expect(
      html.endsWith(
        "<!-- karakeep-ig path=page images=1/2 videos=0/0 status=partial -->",
      ),
    ).toBe(true);
  });
});
