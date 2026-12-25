import { beforeEach, describe, expect, test } from "vitest";

import type { CustomTestContext } from "../testUtils";
import { createTestUser, defaultBeforeEach, getApiCaller } from "../testUtils";

beforeEach<CustomTestContext>(defaultBeforeEach(false));

async function getAdminApi(db: CustomTestContext["db"], email: string) {
  const admin = await createTestUser(db, {
    name: "Admin",
    email,
    role: "admin",
  });
  return getApiCaller(db, admin.id, admin.email, "admin").aiProviders;
}

describe("AI Providers Routes", () => {
  test<CustomTestContext>("createProvider rejects an Ollama provider with no base URL", async ({
    db,
  }) => {
    const api = await getAdminApi(db, "admin1@test.com");

    await expect(
      api.createProvider({ name: "Local Ollama", kind: "ollama" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test<CustomTestContext>("updateProvider rejects clearing the base URL of an Ollama provider", async ({
    db,
  }) => {
    const api = await getAdminApi(db, "admin2@test.com");

    const provider = await api.createProvider({
      name: "Local Ollama",
      kind: "ollama",
      baseUrl: "http://localhost:11434",
    });

    await expect(
      api.updateProvider({ providerId: provider.id, baseUrl: "" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Omitting baseUrl (vs. clearing it) must still be allowed.
    const updated = await api.updateProvider({
      providerId: provider.id,
      name: "Local Ollama (renamed)",
    });
    expect(updated.baseUrl).toBe("http://localhost:11434");
  });

  test<CustomTestContext>("updateProvider allows clearing the base URL of an OpenAI provider", async ({
    db,
  }) => {
    const api = await getAdminApi(db, "admin3@test.com");

    const provider = await api.createProvider({
      name: "OpenAI",
      kind: "openai",
      baseUrl: "https://my-proxy.example.com/v1",
      apiKey: "sk-test",
    });

    const updated = await api.updateProvider({
      providerId: provider.id,
      baseUrl: "",
    });
    expect(updated.baseUrl).toBeNull();
  });

  test<CustomTestContext>("updateProvider never returns the raw API key", async ({
    db,
  }) => {
    const api = await getAdminApi(db, "admin4@test.com");

    const provider = await api.createProvider({
      name: "OpenAI",
      kind: "openai",
      apiKey: "sk-test-secret",
    });

    const updated = await api.updateProvider({
      providerId: provider.id,
      apiKey: "sk-another-secret",
    });
    expect(updated).not.toHaveProperty("apiKey");
    expect(updated.hasApiKey).toBe(true);
  });
});
