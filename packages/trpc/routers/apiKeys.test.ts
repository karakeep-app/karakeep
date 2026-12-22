import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { accounts, apiKeys } from "@karakeep/db/schema";
import { API_KEY_FULL_ACCESS_SCOPE } from "@karakeep/shared/types/apiKeys";

import type { CustomTestContext } from "../testUtils";
import { CREDENTIAL_PROVIDER_ID } from "../auth";
import {
  createTestUser,
  defaultBeforeEach,
  getApiCaller,
  getApiKeyCallerForPlainKey,
} from "../testUtils";

vi.mock("@karakeep/shared/config", async (original) => {
  const mod = (await original()) as typeof import("@karakeep/shared/config");
  return {
    ...mod,
    default: {
      ...mod.default,
      auth: {
        ...mod.default.auth,
        disablePasswordAuth: false,
      },
    },
  };
});

beforeEach<CustomTestContext>(defaultBeforeEach(false));

describe("API Keys Routes", () => {
  describe("create", () => {
    test<CustomTestContext>("rejects a duplicate key name as a bad request", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });
      const api = getApiCaller(db, user.id, user.email).apiKeys;

      await api.create({ name: "Test Key" });

      await expect(api.create({ name: "Test Key" })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    });

    test<CustomTestContext>("creates API key successfully", async ({ db }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const result = await api.create({ name: "Test Key" });

      expect(result.name).toBe("Test Key");
      expect(result.id).toBeDefined();
      expect(result.key).toMatch(/^ak2_[a-f0-9]{20}_[a-f0-9]{32}$/);
      expect(result.createdAt).toBeInstanceOf(Date);
      expect(result.scopes).toEqual([API_KEY_FULL_ACCESS_SCOPE]);
    });

    test<CustomTestContext>("creates API key with explicit scopes", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "scoped-create@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const result = await api.create({
        name: "Scoped Key",
        scopes: ["bookmarks:read", "users:read"],
      });

      expect(result.scopes).toEqual(["bookmarks:read", "users:read"]);
    });

    test<CustomTestContext>("requires authentication", async ({
      unauthedAPICaller,
    }) => {
      await expect(() =>
        unauthedAPICaller.apiKeys.create({ name: "Test Key" }),
      ).rejects.toThrow(/UNAUTHORIZED/);
    });
  });

  describe("list", () => {
    test<CustomTestContext>("lists user's API keys", async ({ db }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;

      await api.create({ name: "Key 1" });
      await api.create({ name: "Key 2" });

      const result = await api.list();

      expect(result.keys).toHaveLength(2);
      expect(result.keys[0]).toMatchObject({
        id: expect.any(String),
        name: expect.any(String),
        createdAt: expect.any(Date),
        keyId: expect.any(String),
        scopes: [API_KEY_FULL_ACCESS_SCOPE],
      });
      expect(result.keys[0]).not.toHaveProperty("key");
    });

    test<CustomTestContext>("returns empty list for new user", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const result = await api.list();

      expect(result.keys).toHaveLength(0);
    });

    test<CustomTestContext>("privacy isolation between users", async ({
      db,
    }) => {
      const user1 = await createTestUser(db, {
        name: "User 1",
        email: "user1@test.com",
        password: "password123",
      });

      const user2 = await createTestUser(db, {
        name: "User 2",
        email: "user2@test.com",
        password: "password123",
      });

      const api1 = getApiCaller(db, user1.id, user1.email).apiKeys;
      const api2 = getApiCaller(db, user2.id, user2.email).apiKeys;

      await api1.create({ name: "User 1 Key" });
      await api2.create({ name: "User 2 Key" });

      const result1 = await api1.list();
      const result2 = await api2.list();

      expect(result1.keys).toHaveLength(1);
      expect(result1.keys[0].name).toBe("User 1 Key");

      expect(result2.keys).toHaveLength(1);
      expect(result2.keys[0].name).toBe("User 2 Key");
    });

    test<CustomTestContext>("requires authentication", async ({
      unauthedAPICaller,
    }) => {
      await expect(() => unauthedAPICaller.apiKeys.list()).rejects.toThrow(
        /UNAUTHORIZED/,
      );
    });
  });
  describe("regenerate", () => {
    test<CustomTestContext>("revokes API key successfully", async ({
      unauthedAPICaller,
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;

      const firstKey = await api.create({ name: "Test Key" });
      const regeneratedKey = await api.regenerate({ id: firstKey.id });

      // Validate the new key
      const validationResult = await unauthedAPICaller.apiKeys.validate({
        apiKey: regeneratedKey.key,
      });
      expect(validationResult.success).toBe(true);

      // Validate the old key is revoked
      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: firstKey.key,
        }),
      ).rejects.toThrow();
    });
  });

  describe("revoke", () => {
    test<CustomTestContext>("revokes API key successfully", async ({ db }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;

      const createdKey = await api.create({ name: "Test Key" });
      await api.revoke({ id: createdKey.id });

      const remainingKeys = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, createdKey.id));

      expect(remainingKeys).toHaveLength(0);
    });

    test<CustomTestContext>("cannot revoke another user's key", async ({
      db,
    }) => {
      const user1 = await createTestUser(db, {
        name: "User 1",
        email: "user1@test.com",
        password: "password123",
      });

      const user2 = await createTestUser(db, {
        name: "User 2",
        email: "user2@test.com",
        password: "password123",
      });

      const api1 = getApiCaller(db, user1.id, user1.email).apiKeys;
      const api2 = getApiCaller(db, user2.id, user2.email).apiKeys;

      const user1Key = await api1.create({ name: "User 1 Key" });

      await api2.revoke({ id: user1Key.id });

      const remainingKeys = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, user1Key.id));

      expect(remainingKeys).toHaveLength(1);
    });

    test<CustomTestContext>("silently handles non-existent key", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;

      await expect(
        api.revoke({ id: "non-existent-id" }),
      ).resolves.toBeUndefined();
    });

    test<CustomTestContext>("requires authentication", async ({
      unauthedAPICaller,
    }) => {
      await expect(() =>
        unauthedAPICaller.apiKeys.revoke({ id: "some-id" }),
      ).rejects.toThrow(/UNAUTHORIZED/);
    });

    test<CustomTestContext>("an API key can revoke itself", async ({
      unauthedAPICaller,
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const key = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Mobile App",
        email: user.email,
        password: "password123",
      });
      const keyCaller = await getApiKeyCallerForPlainKey(db, key.key);

      await keyCaller.apiKeys.revoke({ id: key.id });

      const remainingKeys = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, key.id));
      expect(remainingKeys).toHaveLength(0);
    });

    test<CustomTestContext>("an API key cannot revoke other keys", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const otherKey = await api.create({ name: "Other Key" });
      const key = await api.create({ name: "Caller Key" });
      const keyCaller = await getApiKeyCallerForPlainKey(db, key.key);

      await expect(
        keyCaller.apiKeys.revoke({ id: otherKey.id }),
      ).rejects.toThrow(/API keys can only revoke themselves/);

      const remainingKeys = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, otherKey.id));
      expect(remainingKeys).toHaveLength(1);
    });
  });

  describe("validate", () => {
    test<CustomTestContext>("validates correct API key", async ({
      unauthedAPICaller,
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const createdKey = await api.create({ name: "Test Key" });

      const result = await unauthedAPICaller.apiKeys.validate({
        apiKey: createdKey.key,
      });

      expect(result.success).toBe(true);
    });

    test<CustomTestContext>("rejects invalid API key", async ({
      unauthedAPICaller,
    }) => {
      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: "invalid-key",
        }),
      ).rejects.toThrow();
    });

    test<CustomTestContext>("rejects malformed API key", async ({
      unauthedAPICaller,
    }) => {
      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: "ak2_invalid",
        }),
      ).rejects.toThrow();
    });

    test<CustomTestContext>("rejects non-existent key ID", async ({
      unauthedAPICaller,
    }) => {
      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: "ak2_1234567890abcdef1234_1234567890abcdef1234",
        }),
      ).rejects.toThrow();
    });

    test<CustomTestContext>("rejects key with wrong secret", async ({
      unauthedAPICaller,
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const createdKey = await api.create({ name: "Test Key" });
      const keyParts = createdKey.key.split("_");
      const wrongKey = `${keyParts[0]}_${keyParts[1]}_wrongsecret123456`;

      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: wrongKey,
        }),
      ).rejects.toThrow();
    });

    test<CustomTestContext>("validates revoked key fails", async ({
      unauthedAPICaller,
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const createdKey = await api.create({ name: "Test Key" });
      await api.revoke({ id: createdKey.id });

      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: createdKey.key,
        }),
      ).rejects.toThrow();
    });
  });

  describe("exchange", () => {
    test<CustomTestContext>("exchanges credentials for API key", async ({
      db,
      unauthedAPICaller,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "exchange@test.com",
        password: "password123",
      });

      const result = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Extension Key",
        email: "exchange@test.com",
        password: "password123",
      });

      expect(result.name).toBe("Extension Key");
      expect(result.key).toMatch(/^ak2_[a-f0-9]{20}_[a-f0-9]{32}$/);
      expect(result.createdAt).toBeInstanceOf(Date);
      expect(result.scopes).toEqual([API_KEY_FULL_ACCESS_SCOPE]);

      const dbKeys = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.userId, user.id));

      expect(dbKeys).toHaveLength(1);
      expect(dbKeys[0].name).toBe("Extension Key");
    });

    test<CustomTestContext>("stores emails lowercased and matches them case-insensitively", async ({
      db,
      unauthedAPICaller,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "Mixed.Case@Test.com",
        password: "password123",
      });
      expect(user.email).toBe("mixed.case@test.com");

      const result = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Extension Key",
        email: "MIXED.case@test.COM",
        password: "password123",
      });
      expect(result.name).toBe("Extension Key");
    });

    test<CustomTestContext>("exchanges credentials for API key with explicit scopes", async ({
      db,
      unauthedAPICaller,
    }) => {
      const user = await createTestUser(db, {
        name: "Scoped Exchange User",
        email: "scoped-exchange@test.com",
        password: "password123",
      });

      const result = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Scoped Extension Key",
        email: "scoped-exchange@test.com",
        password: "password123",
        scopes: ["bookmarks:read", "users:read"],
      });

      expect(result.scopes).toEqual(["bookmarks:read", "users:read"]);

      const dbKeys = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.userId, user.id));

      expect(dbKeys).toHaveLength(1);
      expect(dbKeys[0].scopes).toEqual(["bookmarks:read", "users:read"]);
    });

    test<CustomTestContext>("rejects wrong password", async ({
      db,
      unauthedAPICaller,
    }) => {
      await createTestUser(db, {
        name: "Test User",
        email: "wrongpass@test.com",
        password: "password123",
      });

      await expect(() =>
        unauthedAPICaller.apiKeys.exchange({
          keyName: "Extension Key",
          email: "wrongpass@test.com",
          password: "wrongpassword",
        }),
      ).rejects.toThrow(/UNAUTHORIZED/);
    });

    test<CustomTestContext>("rejects non-existent user", async ({
      unauthedAPICaller,
    }) => {
      await expect(() =>
        unauthedAPICaller.apiKeys.exchange({
          keyName: "Extension Key",
          email: "nonexistent@test.com",
          password: "password123",
        }),
      ).rejects.toThrow(/UNAUTHORIZED/);
    });

    test<CustomTestContext>("exchanges a legacy salted password", async ({
      db,
      unauthedAPICaller,
    }) => {
      // Users created before the better-auth migration have their password
      // stored as bcrypt(password + salt) in a `bcrypt-salted:` hash.
      const user = await createTestUser(db, {
        name: "Legacy User",
        email: "legacy@test.com",
      });
      const salt = "legacy-salt";
      await db.insert(accounts).values({
        userId: user.id,
        accountId: user.id,
        providerId: CREDENTIAL_PROVIDER_ID,
        password: `bcrypt-salted:${salt}:${await bcrypt.hash("password123" + salt, 10)}`,
      });

      await expect(() =>
        unauthedAPICaller.apiKeys.exchange({
          keyName: "Legacy Key",
          email: "legacy@test.com",
          password: "wrongpassword",
        }),
      ).rejects.toThrow(/UNAUTHORIZED/);

      const result = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Legacy Key",
        email: "legacy@test.com",
        password: "password123",
      });
      expect(result.name).toBe("Legacy Key");

      const validationResult = await unauthedAPICaller.apiKeys.validate({
        apiKey: result.key,
      });
      expect(validationResult.success).toBe(true);
    });

    test<CustomTestContext>("rejects user without a credential account", async ({
      db,
      unauthedAPICaller,
    }) => {
      await createTestUser(db, {
        name: "OAuth User",
        email: "oauth-exchange@test.com",
      });

      await expect(() =>
        unauthedAPICaller.apiKeys.exchange({
          keyName: "Extension Key",
          email: "oauth-exchange@test.com",
          password: "password123",
        }),
      ).rejects.toThrow(/UNAUTHORIZED/);
    });

    test<CustomTestContext>("rejects unverified user when email verification is enabled", async ({
      db,
    }) => {
      // Create user with password but without email verification
      await createTestUser(db, {
        name: "Unverified User",
        email: "unverified@test.com",
        password: "password123",
      });

      // Mock serverConfig to enable email verification requirement
      const originalConfig = (await import("@karakeep/shared/config")).default;
      vi.spyOn(
        originalConfig.auth,
        "emailVerificationRequired",
        "get",
      ).mockReturnValue(true);

      const { createCallerFactory } = await import("../index");
      const { appRouter } = await import("./_app");
      const createCaller = createCallerFactory(appRouter);
      const caller = createCaller({
        user: null,
        auth: null,
        db,
        req: { ip: null },
      });

      // Attempting to exchange should fail with verification error
      await expect(() =>
        caller.apiKeys.exchange({
          keyName: "Extension Key",
          email: "unverified@test.com",
          password: "password123",
        }),
      ).rejects.toThrow(/verify your email/i);

      vi.restoreAllMocks();
    });
  });

  describe("integration scenarios", () => {
    test<CustomTestContext>("full API key lifecycle", async ({
      unauthedAPICaller,
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "lifecycle@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;

      const createdKey = await api.create({ name: "Lifecycle Test" });

      const validationResult = await unauthedAPICaller.apiKeys.validate({
        apiKey: createdKey.key,
      });
      expect(validationResult.success).toBe(true);

      const listResult = await api.list();
      expect(listResult.keys).toHaveLength(1);
      expect(listResult.keys[0].name).toBe("Lifecycle Test");

      await api.revoke({ id: createdKey.id });

      await expect(() =>
        unauthedAPICaller.apiKeys.validate({
          apiKey: createdKey.key,
        }),
      ).rejects.toThrow();

      const finalListResult = await api.list();
      expect(finalListResult.keys).toHaveLength(0);
    });

    test<CustomTestContext>("multiple keys per user", async ({ db }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "multikey@test.com",
        password: "password123",
      });

      const api = getApiCaller(db, user.id, user.email).apiKeys;

      await api.create({ name: "Key 1" });
      const key2 = await api.create({ name: "Key 2" });
      await api.create({ name: "Key 3" });

      const listResult = await api.list();
      expect(listResult.keys).toHaveLength(3);

      const keyNames = listResult.keys.map((k) => k.name).sort();
      expect(keyNames).toEqual(["Key 1", "Key 2", "Key 3"]);

      await api.revoke({ id: key2.id });

      const updatedListResult = await api.list();
      expect(updatedListResult.keys).toHaveLength(2);

      const remainingNames = updatedListResult.keys.map((k) => k.name).sort();
      expect(remainingNames).toEqual(["Key 1", "Key 3"]);
    });

    test<CustomTestContext>("exchange creates usable key", async ({
      db,
      unauthedAPICaller,
    }) => {
      await createTestUser(db, {
        name: "Exchange User",
        email: "exchangetest@test.com",
        password: "password123",
      });

      const exchangedKey = await unauthedAPICaller.apiKeys.exchange({
        keyName: "Exchange Test Key",
        email: "exchangetest@test.com",
        password: "password123",
      });

      const validationResult = await unauthedAPICaller.apiKeys.validate({
        apiKey: exchangedKey.key,
      });

      expect(validationResult.success).toBe(true);
    });
  });

  describe("scope enforcement", () => {
    test<CustomTestContext>("fullaccess API key auth cannot manage API keys", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Meta User",
        email: "meta@test.com",
        password: "password123",
      });

      const sessionCaller = getApiCaller(db, user.id, user.email);
      const fullAccessKey = await sessionCaller.apiKeys.create({
        name: "Full Access Key",
      });

      const apiKeyCaller = await getApiKeyCallerForPlainKey(
        db,
        fullAccessKey.key,
      );

      await expect(() => apiKeyCaller.apiKeys.list()).rejects.toThrow(
        /FORBIDDEN|API keys are not allowed for this endpoint/i,
      );
    });
  });

  describe("backward compatibility", () => {
    test<CustomTestContext>("validates version 1 keys continues to work", async ({
      db,
    }) => {
      const user = await createTestUser(db, {
        name: "Test User",
        email: "test@test.com",
        password: "password123",
      });

      // Manually generated v1 key and its corresponding hash
      const key = "ak1_1316296acfe14b7961d5_aa88970c058be93e3c7a";
      await db
        .insert(apiKeys)
        .values({
          name: "Test Key",
          userId: user.id,
          keyId: "1316296acfe14b7961d5",
          keyHash:
            "$2a$10$pnJyG.0NPTHImX/nukeUteibD//ztBg4MTjWYRI9n3d54Z/TWvcNC",
        })
        .returning();

      const api = getApiCaller(db, user.id, user.email).apiKeys;
      const result = await api.validate({ apiKey: key });

      expect(result.success).toBe(true);
    });
  });
});
