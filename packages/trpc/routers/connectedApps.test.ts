import { beforeEach, describe, expect, test } from "vitest";

import {
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "@karakeep/db/schema";

import type { CustomTestContext, TestDB } from "../testUtils";
import { defaultBeforeEach, getApiCaller } from "../testUtils";

beforeEach<CustomTestContext>(defaultBeforeEach(true));

async function connect(db: TestDB, userId: string, clientId: string) {
  await db
    .insert(oauthClients)
    .values({
      clientId,
      name: `App ${clientId}`,
      uri: "https://example.com",
      redirectUris: "[]",
    })
    .onConflictDoNothing();
  await db
    .insert(oauthConsents)
    .values({ clientId, userId, scopes: "[]", createdAt: new Date() });
  await db.insert(oauthRefreshTokens).values({
    token: `${userId}-${clientId}`,
    clientId,
    userId,
    scopes: "[]",
  });
}

describe("Connected apps routes", () => {
  test<CustomTestContext>("lists and disconnects only the user's own apps", async ({
    apiCallers,
    db,
  }) => {
    const [first, second] = apiCallers;
    const { id: firstId } = await first.users.whoami();
    const { id: secondId } = await second.users.whoami();
    await connect(db, firstId, "a");
    await connect(db, firstId, "b");
    await connect(db, secondId, "a");

    const { apps } = await first.connectedApps.list();
    expect(apps.map((app) => app.clientId).sort()).toEqual(["a", "b"]);
    expect(apps[0].uri).toBe("https://example.com");

    await first.connectedApps.disconnect({ clientId: "a" });

    expect(
      (await first.connectedApps.list()).apps.map((app) => app.clientId),
    ).toEqual(["b"]);
    expect((await second.connectedApps.list()).apps).toHaveLength(1);
    const tokens = await db.query.oauthRefreshTokens.findMany();
    expect(tokens.map((token) => token.token).sort()).toEqual(
      [`${firstId}-b`, `${secondId}-a`].sort(),
    );

    await expect(
      first.connectedApps.disconnect({ clientId: "a" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test<CustomTestContext>("isn't available to API keys and apps", async ({
    db,
    apiCallers,
  }) => {
    const { id } = await apiCallers[0].users.whoami();
    const api = getApiCaller(db, id, undefined, "user", {
      type: "apiKey",
      keyId: "key",
      scopes: ["fullaccess"],
    }).connectedApps;
    await expect(api.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(api.disconnect({ clientId: "a" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
