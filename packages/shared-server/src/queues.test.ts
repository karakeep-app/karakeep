import { describe, expect, it } from "vitest";

import { buildCrawlIdempotencyKey, zEmbeddingsRequestSchema } from "./queues";

describe("buildCrawlIdempotencyKey", () => {
  it("gives the same key whether a flag is left out or set to its default", () => {
    expect(
      buildCrawlIdempotencyKey({
        bookmarkId: "b1",
        archiveFullPage: true,
        offlineCopiesOnly: true,
      }),
    ).toBe(
      buildCrawlIdempotencyKey({
        offlineCopiesOnly: true,
        storePdf: false,
        archiveFullPage: true,
        bookmarkId: "b1",
      }),
    );
  });

  it("gives different keys for different crawls", () => {
    const base = { bookmarkId: "b1", archiveFullPage: true };
    expect(buildCrawlIdempotencyKey(base)).not.toBe(
      buildCrawlIdempotencyKey({ ...base, offlineCopiesOnly: true }),
    );
    expect(buildCrawlIdempotencyKey(base)).not.toBe(
      buildCrawlIdempotencyKey({ ...base, runInference: false }),
    );
  });
});

describe("zEmbeddingsRequestSchema", () => {
  it("accepts an index job enqueued by a version without generations", () => {
    // Jobs queued before the generation field existed must still validate and
    // write as before.
    expect(
      zEmbeddingsRequestSchema.parse({
        type: "index",
        bookmarkId: "b1",
        userId: "u1",
        embedding: [0.1, 0.2],
      }),
    ).toEqual({
      type: "index",
      bookmarkId: "b1",
      userId: "u1",
      embedding: [0.1, 0.2],
    });
  });

  it("keeps the generation of an index job that carries one", () => {
    expect(
      zEmbeddingsRequestSchema.parse({
        type: "index",
        bookmarkId: "b1",
        userId: "u1",
        embedding: [0.1, 0.2],
        generation: 3,
      }),
    ).toMatchObject({ generation: 3 });
  });

  it("keeps the repair attempt on both job kinds", () => {
    expect(
      zEmbeddingsRequestSchema.parse({
        type: "embed",
        bookmarkId: "b1",
        force: true,
        runTaggingOnComplete: false,
        repairAttempt: 2,
      }),
    ).toMatchObject({ repairAttempt: 2 });
    expect(
      zEmbeddingsRequestSchema.parse({
        type: "index",
        bookmarkId: "b1",
        userId: "u1",
        embedding: [0.1, 0.2],
        generation: 3,
        repairAttempt: 1,
      }),
    ).toMatchObject({ repairAttempt: 1 });
  });
});
