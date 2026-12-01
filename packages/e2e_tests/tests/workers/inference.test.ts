import { readFile } from "node:fs/promises";
import { assert, beforeEach, describe, expect, inject, it } from "vitest";

import { createKarakeepClient } from "@karakeep/sdk";

import { createTestUser, uploadTestAsset } from "../../utils/api";
import { createTestPdfFileWithText } from "../../utils/assets";
import { waitUntil } from "../../utils/general";
import { getTrpcClient } from "../../utils/trpc";

describe("Inference Worker Tests", () => {
  const port = inject("karakeepPort");

  if (!port) {
    throw new Error("Missing required environment variables");
  }

  let client: ReturnType<typeof createKarakeepClient>;
  let trpc: ReturnType<typeof getTrpcClient>;
  let apiKey: string;

  beforeEach(async () => {
    apiKey = await createTestUser();
    client = createKarakeepClient({
      baseUrl: `http://localhost:${port}/api/v1/`,
      headers: {
        "Content-Type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
    });
    trpc = getTrpcClient(apiKey);
  });

  it("auto-tags text bookmarks", async () => {
    await trpc.users.updateSettings.mutate({
      autoTaggingEnabled: true,
    });

    const { data: createdBookmark, error } = await client.POST("/bookmarks", {
      body: {
        type: "text",
        title: "Inference text bookmark",
        text: "Karakeep should tag this bookmark through the inference worker.",
      },
    });

    if (error) {
      throw error;
    }
    assert(createdBookmark);

    await waitUntil(async () => {
      const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
        params: {
          path: {
            bookmarkId: createdBookmark.id,
          },
        },
      });

      return bookmark?.taggingStatus === "success";
    }, "Text bookmark tagging completes");

    const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    });

    assert(bookmark);
    expect(bookmark.taggingStatus).toBe("success");
    expect(bookmark.tags.map((tag) => tag.name)).toEqual(
      expect.arrayContaining(["ai-generated", "karakeep", "worker-test"]),
    );
  }, 120000);

  it.each([
    { title: undefined, description: undefined },
    { title: "My photo", description: "My own caption" },
  ])(
    "tags an image while filling only missing display text (%o)",
    async ({ title, description }) => {
      // Upload through the public API so preprocessing, inference and search
      // all see the same asset that a web or mobile upload would create.
      const bytes = await readFile(
        new URL("../../setup/html/image.png", import.meta.url),
      );
      const upload = await uploadTestAsset(
        apiKey,
        port,
        new File([new Uint8Array(bytes)], "photo.png", { type: "image/png" }),
      );
      const { data: created, error } = await client.POST("/bookmarks", {
        body: {
          type: "asset",
          assetType: "image",
          assetId: upload.assetId,
          fileName: upload.fileName,
          title,
          description,
        },
      });
      if (error) throw error;
      assert(created);
      const expectedTitle = title ?? "Harbor at dusk";
      const expectedDescription =
        description ?? "A lighthouse overlooks the waterfront.";
      // These search terms occur only in the description, never in tags or filenames.
      await waitUntil(async () => {
        const { data } = await client.GET("/bookmarks/search", {
          params: { query: { q: description ? "caption" : "waterfront" } },
        });
        return data?.bookmarks.some((b) => b.id === created.id) === true;
      }, "Image description is searchable");
      await waitUntil(async () => {
        const b = await trpc.bookmarks.getBookmark.query({
          bookmarkId: created.id,
        });
        return (
          b.tags.some((t) => t.name === "landscape") &&
          b.taggingStatus === "success"
        );
      }, "Image tagging completes");
      // Read after tagging finishes so the preservation case catches overwrites.
      const tagged = await trpc.bookmarks.getBookmark.query({
        bookmarkId: created.id,
      });
      assert(tagged.content.type === "asset");
      expect(tagged.title).toBe(expectedTitle);
      expect(tagged.content.description).toBe(expectedDescription);
    },
    120000,
  );

  it("auto-summarizes text bookmarks", async () => {
    await trpc.users.updateSettings.mutate({
      autoSummarizationEnabled: true,
    });

    const { data: createdBookmark, error } = await client.POST("/bookmarks", {
      body: {
        type: "text",
        title: "Inference text bookmark",
        text: "Karakeep should summarize this bookmark through the inference worker.",
      },
    });

    if (error) {
      throw error;
    }
    assert(createdBookmark);

    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        });

        return bookmark?.summarizationStatus === "success";
      },
      "Text bookmark summarization completes",
      120000,
    );

    const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    });

    assert(bookmark);
    expect(bookmark.summarizationStatus).toBe("success");
    expect(bookmark.summary).toBe(
      "This page contains a short Hello World test document used to verify Karakeep's inference worker end-to-end.",
    );
  }, 120000);

  it("does not record a summary for a text bookmark with no content", async () => {
    await trpc.users.updateSettings.mutate({
      autoSummarizationEnabled: true,
    });

    const { data: createdBookmark, error } = await client.POST("/bookmarks", {
      body: {
        type: "text",
        title: "Blank note",
        text: "   ",
      },
    });

    if (error) {
      throw error;
    }
    assert(createdBookmark);
    expect(createdBookmark.summarizationStatus).toBe("pending");

    // The job runs and finds nothing to summarize, so it must clear the pending
    // state rather than claim a success it never produced.
    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        });

        return bookmark?.summarizationStatus !== "pending";
      },
      "Blank text bookmark summarization settles",
      120000,
    );

    const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    });

    assert(bookmark);
    expect(bookmark.summarizationStatus).toBeNull();
    expect(bookmark.summary).toBeNull();
  }, 120000);

  it("auto-summarizes asset bookmarks from their extracted text", async () => {
    await trpc.users.updateSettings.mutate({
      autoSummarizationEnabled: true,
    });

    const upload = await uploadTestAsset(
      apiKey,
      port,
      createTestPdfFileWithText(),
    );

    const { data: createdBookmark, error } = await client.POST("/bookmarks", {
      body: {
        type: "asset",
        assetType: "pdf",
        assetId: upload.assetId,
        fileName: upload.fileName,
      },
    });

    if (error) {
      throw error;
    }
    assert(createdBookmark);

    // Asset preprocessing extracts the PDF text first, and only then is a
    // summarization job enqueued.
    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        });

        return bookmark?.summarizationStatus === "success";
      },
      "Asset bookmark summarization completes",
      120000,
    );

    const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    });

    assert(bookmark);
    expect(bookmark.summarizationStatus).toBe("success");
    expect(bookmark.summary).toBe(
      "This page contains a short Hello World test document used to verify Karakeep's inference worker end-to-end.",
    );
  }, 120000);

  it("auto-tags and summarizes crawled link bookmarks", async () => {
    await trpc.users.updateSettings.mutate({
      autoTaggingEnabled: true,
      autoSummarizationEnabled: true,
    });

    const { data: createdBookmark, error } = await client.POST("/bookmarks", {
      body: {
        type: "link",
        title: "Inference link bookmark",
        url: "http://nginx:80/hello.html",
      },
    });

    if (error) {
      throw error;
    }
    assert(createdBookmark);

    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        });

        return (
          bookmark?.taggingStatus === "success" &&
          bookmark?.summarizationStatus === "success"
        );
      },
      "Link bookmark inference completes",
      120000,
    );

    const { data: bookmark } = await client.GET("/bookmarks/{bookmarkId}", {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    });

    assert(bookmark);
    expect(bookmark.taggingStatus).toBe("success");
    expect(bookmark.summarizationStatus).toBe("success");
    expect(bookmark.summary).toBe(
      "This page contains a short Hello World test document used to verify Karakeep's inference worker end-to-end.",
    );
    expect(bookmark.tags.map((tag) => tag.name)).toEqual(
      expect.arrayContaining(["ai-generated", "karakeep", "worker-test"]),
    );
  }, 120000);
});
