import { afterEach, describe, expect, test, vi } from "vitest";

import {
  GET as getApiCatalog,
  HEAD as headApiCatalog,
} from "./api-catalog/route";
import { GET as getChangePassword } from "./change-password/route";
import { GET as getSecurityTxt } from "./security.txt/route";

describe("well-known routes", () => {
  test("serves security.txt with the required fields", async () => {
    const response = getSecurityTxt();
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(body).toContain("Contact: mailto:security@karakeep.com\n");
    expect(body).toContain("Expires: 2027-08-01T00:00:00Z\n");
    expect(body).toContain("Preferred-Languages: en\n");
  });

  test("redirects password managers to account security settings", () => {
    const response = getChangePassword();

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/settings/info#security");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  test("serves an RFC 9727 API catalog", async () => {
    const response = getApiCatalog();
    const body = (await response.json()) as {
      linkset: {
        anchor: string;
        item?: { href: string }[];
      }[];
    };

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    );
    expect(response.headers.get("Link")).toContain('rel="api-catalog"');
    expect(body.linkset[0]?.item?.[0]?.href).toBe(
      "http://localhost:3000/api/v1",
    );
  });

  test("serves API catalog headers for HEAD requests", async () => {
    const response = headApiCatalog();

    expect(response.status).toBe(200);
    expect(response.headers.get("Link")).toContain('rel="api-catalog"');
    expect(await response.text()).toBe("");
  });
});

describe("auth.md", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function getAuthMd(env: Record<string, string>) {
    vi.resetModules();
    vi.stubEnv("NEXTAUTH_URL", "https://karakeep.example.com");
    for (const [key, value] of Object.entries(env)) {
      vi.stubEnv(key, value);
    }
    const { GET } = await import("../auth.md/route");
    const response = GET();
    expect(response.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    return response.text();
  }

  test("describes API keys using the server's own address", async () => {
    const body = await getAuthMd({});

    expect(body).toMatch(/^# .*auth\.md\n/);
    expect(body).toContain("https://karakeep.example.com/settings/api-keys");
    expect(body).toContain("https://karakeep.example.com/signup");
    expect(body).not.toContain("https://karakeep.example.com/mcp");
  });

  test("describes the MCP server when it's enabled", async () => {
    const body = await getAuthMd({ MCP_SERVER_ENABLED: "true" });

    expect(body).toContain("https://karakeep.example.com/mcp\n");
    expect(body).toContain("https://karakeep.example.com/api\n");
  });

  test("describes OAuth for the API when only that is enabled", async () => {
    const body = await getAuthMd({ OAUTH_SERVER_ENABLED: "true" });

    expect(body).toContain("https://karakeep.example.com/api\n");
    expect(body).not.toContain("https://karakeep.example.com/mcp");
  });

  test.each(["DISABLE_SIGNUPS", "DISABLE_PASSWORD_AUTH"])(
    "doesn't link to the sign-up page with %s",
    async (name) => {
      const body = await getAuthMd({ [name]: "true" });

      expect(body).not.toContain("https://karakeep.example.com/signup");
    },
  );
});
