import { describe, expect, it, vi } from "vitest";

import { MeiliSearchVectorClient } from "..";

type ClientIndex = ConstructorParameters<typeof MeiliSearchVectorClient>[0];
type Client = ConstructorParameters<typeof MeiliSearchVectorClient>[1];

function setup(hits: { id: string; _rankingScore: number }[]) {
  const searchSimilarDocuments = vi.fn().mockResolvedValue({
    hits,
    processingTimeMs: 2,
  });
  const client = new MeiliSearchVectorClient(
    { searchSimilarDocuments } as unknown as ClientIndex,
    {} as unknown as Client,
    30,
    100,
    100,
  );
  return { client, searchSimilarDocuments };
}

describe("MeiliSearchVectorClient.findSimilar", () => {
  it("forwards the offset and threshold and probes one extra hit", async () => {
    const { client, searchSimilarDocuments } = setup([
      { id: "b1", _rankingScore: 1 },
      { id: "b2", _rankingScore: 0.9 },
      { id: "b3", _rankingScore: 0.8 },
    ]);
    const resp = await client.findSimilar({
      userId: "u1",
      id: "anchor",
      limit: 2,
      offset: 3,
      rankingScoreThreshold: 0.6,
    });

    expect(searchSimilarDocuments).toHaveBeenCalledWith({
      id: "anchor",
      filter: ['userId = "u1"'],
      offset: 3,
      limit: 3,
      attributesToRetrieve: ["id"],
      showRankingScore: true,
      embedder: "default",
      rankingScoreThreshold: 0.6,
    });
    expect(resp.hits).toEqual([
      { id: "b1", score: 1 },
      { id: "b2", score: 0.9 },
    ]);
    expect(resp.hasMore).toBe(true);
    expect(resp.processingTimeMs).toBe(2);
  });

  it("keeps the default threshold when none is passed", async () => {
    const { client, searchSimilarDocuments } = setup([]);
    const resp = await client.findSimilar({ userId: "u1", id: "anchor" });

    expect(searchSimilarDocuments.mock.calls[0][0]).toMatchObject({
      limit: 11,
      rankingScoreThreshold: 0.75,
    });
    expect(resp.hasMore).toBe(false);
  });
});
