import { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import * as z from "zod";

import { BearerAuth } from "./common";
import { UnauthorizedResponse } from "./errors";

export const registry = new OpenAPIRegistry();

export const AssetIdSchema = registry.registerParameter(
  "AssetId",
  z.string().openapi({
    param: {
      name: "assetId",
      in: "path",
    },
    description: "The unique identifier of the asset.",
    example: "ieidlxygmwj87oxz5hxttoc8",
  }),
);

registry.registerPath({
  operationId: "uploadAsset",
  method: "post",
  path: "/assets",
  description:
    "Upload a binary file as a new asset. The uploaded asset can then be attached to a bookmark via the POST /bookmarks/{bookmarkId}/assets endpoint.",
  summary: "Upload a new asset",
  tags: ["Assets"],
  security: [{ [BearerAuth.name]: [] }],
  request: {
    body: {
      description: "The file to upload as multipart/form-data.",
      content: {
        "multipart/form-data": {
          schema: z.object({
            purpose: z
              .literal("attachment")
              .optional()
              .describe(
                "Allow arbitrary files as userUploaded attachments. Omit for existing preview/asset bookmark uploads.",
              ),
            file: z.instanceof(File).openapi({
              description: "File to be uploaded",
              type: "string",
              format: "binary",
            }),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description:
        "The asset was uploaded successfully. Returns metadata about the uploaded asset.",
      content: {
        "application/json": {
          schema: z
            .object({
              assetId: z
                .string()
                .describe(
                  "The unique identifier assigned to the uploaded asset.",
                ),
              contentType: z
                .string()
                .describe("The MIME type of the uploaded file."),
              size: z
                .number()
                .describe("The size of the uploaded file in bytes."),
              fileName: z
                .string()
                .describe("The original file name of the uploaded file."),
            })
            .openapi("UploadedAsset"),
        },
      },
    },
    401: UnauthorizedResponse,
  },
});

registry.registerPath({
  operationId: "getAsset",
  method: "get",
  path: "/assets/{assetId}",
  description:
    "Download an asset's binary content. The response Content-Type header is set based on the asset's MIME type. Generic attachments use Content-Disposition: attachment and X-Content-Type-Options: nosniff, including via signed URLs.",
  summary: "Get a single asset",
  tags: ["Assets"],
  security: [{ [BearerAuth.name]: [] }],
  request: {
    params: z.object({ assetId: AssetIdSchema }),
  },
  responses: {
    200: {
      description:
        "The asset's binary content. The Content-Type header reflects the asset's MIME type (e.g., image/png, application/pdf).",
    },
    307: {
      description:
        "Temporary redirect to a presigned S3 URL when direct downloads are enabled. Follow it without forwarding Karakeep credentials.",
    },
    401: UnauthorizedResponse,
  },
});

registry.registerPath({
  operationId: "getAssetSignedUrl",
  method: "get",
  path: "/assets/{assetId}/signed-url",
  description:
    "Generate a temporary signed URL that can be used to download an asset without sending an API key.",
  summary: "Get a signed asset URL",
  tags: ["Assets"],
  security: [{ [BearerAuth.name]: [] }],
  request: {
    params: z.object({ assetId: AssetIdSchema }),
  },
  responses: {
    200: {
      description:
        "A temporary signed URL for downloading the asset and its expiration time.",
      content: {
        "application/json": {
          schema: z
            .object({
              assetId: z
                .string()
                .describe("The unique identifier of the asset."),
              signedUrl: z
                .string()
                .url()
                .describe("The temporary URL for downloading the asset."),
              expiresAt: z
                .string()
                .datetime()
                .describe("When the signed URL expires, in ISO 8601 format."),
            })
            .openapi("SignedAssetUrl"),
        },
      },
    },
    401: UnauthorizedResponse,
  },
});
