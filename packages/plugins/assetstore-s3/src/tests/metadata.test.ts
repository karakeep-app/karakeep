import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";

import { S3AssetStore } from "..";

// Keeps the user-defined metadata of the last upload, like S3 would.
function createStore(stored: Record<string, string> = {}) {
  const bucket = { metadata: stored };
  const client = {
    send: async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        bucket.metadata = command.input.Metadata ?? {};
        return {};
      }
      if (command instanceof HeadObjectCommand) {
        return { Metadata: bucket.metadata };
      }
      throw new Error("Unexpected command");
    },
  } as unknown as S3Client;
  return { bucket, store: new S3AssetStore(client, "test") };
}

const ids = { userId: "user", assetId: "asset" };

describe("S3AssetStore file name metadata", () => {
  it("stores non-ASCII file names as ASCII and reads them back", async () => {
    const { bucket, store } = createStore();
    const metadata = {
      contentType: "application/pdf",
      fileName: "報告 Größe.pdf",
    };

    await store.saveAsset({ ...ids, asset: Buffer.from("x"), metadata });

    expect(Object.keys(bucket.metadata).sort()).toEqual([
      "content-type",
      "file-name",
    ]);
    expect(bucket.metadata["file-name"]).toMatch(/^[\x20-\x7e]+$/);
    expect(await store.readAssetMetadata(ids)).toEqual(metadata);
  });

  it("stores ASCII file names verbatim", async () => {
    const { bucket, store } = createStore();
    const metadata = { contentType: "application/pdf", fileName: "report.pdf" };

    await store.saveAsset({ ...ids, asset: Buffer.from("x"), metadata });

    expect(bucket.metadata["file-name"]).toBe("report.pdf");
    expect(await store.readAssetMetadata(ids)).toEqual(metadata);
  });

  it("does not decode names of objects written with the doubled prefix", async () => {
    // Those were never encoded, so a look-alike is the literal file name.
    const fileName = "=?UTF-8?B?SGVsbG8=?=";
    const { store } = createStore({
      "x-amz-meta-content-type": "application/pdf",
      "x-amz-meta-file-name": fileName,
    });

    expect(await store.readAssetMetadata(ids)).toEqual({
      contentType: "application/pdf",
      fileName,
    });
  });
});
