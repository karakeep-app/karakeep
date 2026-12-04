import { zUploadResponseSchema } from "@karakeep/shared/types/uploads";

import { getPluginSettings } from "./settings";

export async function uploadAsset(file: File) {
  const { address, apiKey, customHeaders } = await getPluginSettings();
  const headers = new Headers({ Authorization: `Bearer ${apiKey}` });
  for (const [key, value] of Object.entries(customHeaders)) {
    headers.set(key, value);
  }

  const body = new FormData();
  body.append("file", file);

  const response = await fetch(`${address}/api/assets`, {
    method: "POST",
    headers,
    body,
  });
  if (!response.ok) {
    throw new Error(
      `Failed to upload asset: ${response.status} ${await response.text()}`,
    );
  }

  return zUploadResponseSchema.parse(await response.json());
}
