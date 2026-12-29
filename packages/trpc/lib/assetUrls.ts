import type { z } from "zod";

import serverConfig from "@karakeep/shared/config";
import { createSignedToken } from "@karakeep/shared-server/signedTokens";
import type { zAssetSignedTokenSchema } from "@karakeep/shared/types/assets";

export function getPublicSignedAssetUrl(
  assetId: string,
  assetOwnerId: string,
  expireAt: number,
) {
  const payload: z.infer<typeof zAssetSignedTokenSchema> = {
    assetId,
    userId: assetOwnerId,
  };
  const signedToken = createSignedToken(
    payload,
    serverConfig.signingSecret(),
    expireAt,
  );
  return `${serverConfig.publicApiUrl}/public/assets/${assetId}?token=${signedToken}`;
}
