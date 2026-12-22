import { generateKeyPairSync, sign } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { ServerType } from "@hono/node-server";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const MCP_URL = "https://mcp.example.com/mcp";
const METADATA_URL =
  "https://mcp.example.com/.well-known/oauth-protected-resource/mcp";
const PUBLIC_URL = "https://karakeep.example.com";
const ISSUER = `${PUBLIC_URL}/api/auth`;

const keys = generateKeyPairSync("ed25519");
const base64url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function createToken({
  key = keys.privateKey,
  typ = "at+jwt",
  ...claims
}: Record<string, unknown> & {
  key?: typeof keys.privateKey;
  typ?: string;
} = {}) {
  const now = Math.floor(Date.now() / 1000);
  const content = [
    base64url({ alg: "EdDSA", kid: "key", typ }),
    base64url({
      iss: ISSUER,
      aud: MCP_URL,
      sub: "user",
      azp: "client",
      iat: now,
      exp: now + 60,
      ...claims,
    }),
  ].join(".");
  return `${content}.${sign(null, Buffer.from(content), key).toString("base64url")}`;
}

// Stands in for Karakeep: publishes the signing key, and records which user each
// API request was made as.
let apiRequests: string[] = [];
let beforeApiResponse: () => Promise<void> | void = () => undefined;
const karakeep = new Hono();
karakeep.get("/api/auth/jwks", (c) =>
  c.json({
    keys: [
      {
        ...keys.publicKey.export({ format: "jwk" }),
        alg: "EdDSA",
        kid: "key",
      },
    ],
  }),
);
karakeep.on(["GET", "DELETE"], "/api/v1/lists/:listId", async (c) => {
  const token = (c.req.header("authorization") ?? "").replace("Bearer ", "");
  const { sub } = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString(),
  );
  const id = c.req.param("listId");
  apiRequests.push(`${sub}: ${c.req.method} ${id}`);
  await beforeApiResponse();
  return c.req.method === "GET"
    ? c.json({ id, name: id, icon: "📚", parentId: null })
    : c.body(null, 204);
});

let server: ServerType;
let app: Hono;
let karakeepClient: (typeof import("./shared"))["karakeepClient"];

beforeAll(async () => {
  server = await new Promise<ServerType>((resolve) => {
    const s = serve({ fetch: karakeep.fetch, port: 0 }, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  // The trailing slashes are valid, and Karakeep drops them from its own URL.
  vi.stubEnv("KARAKEEP_API_ADDR", `http://localhost:${port}/`);
  vi.stubEnv("KARAKEEP_PUBLIC_URL", `${PUBLIC_URL}/`);
  vi.stubEnv("KARAKEEP_MCP_SERVER_URL", MCP_URL);
  vi.stubEnv("KARAKEEP_API_KEY", "api-key");

  // These read the environment when they're imported.
  const shared = await import("./shared");
  karakeepClient = shared.karakeepClient;
  await import("./lists");
  const { createHttpApp } = await import("./http");
  app = createHttpApp(shared.createMcpServer);
});

afterAll(() => {
  vi.unstubAllEnvs();
  server.close();
});

beforeEach(() => {
  apiRequests = [];
  beforeApiResponse = () => undefined;
});

// Deleting a list takes two API requests: getting it, then deleting it.
function deleteList(
  listId: string,
  token?: string,
  headers: Record<string, string> = {},
) {
  return app.request(MCP_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "delete-list", arguments: { listId } },
    }),
  });
}

describe("discovery", () => {
  it.each([METADATA_URL, METADATA_URL.replace(/\/mcp$/, "")])(
    "points clients to Karakeep at %s",
    async (url) => {
      const res = await app.request(url);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        resource: MCP_URL,
        authorization_servers: [ISSUER],
      });
    },
  );

  it("tells clients without a token where to sign in", async () => {
    const res = await deleteList("list");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      `resource_metadata="${METADATA_URL}"`,
    );
    expect(apiRequests).toEqual([]);
  });
});

describe("origin", () => {
  it.each(["https://evil.example.com", "null"])(
    "rejects requests from %s",
    async (origin) => {
      const res = await deleteList("list", createToken(), { origin });
      expect(res.status).toBe(403);
      expect(apiRequests).toEqual([]);
    },
  );

  it("accepts requests from its own origin", async () => {
    const res = await deleteList("list", createToken(), {
      origin: "https://mcp.example.com",
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Deleted list");
  });
});

describe("access tokens", () => {
  it.each([
    ["for another resource", { aud: "https://other.example.com/mcp" }],
    ["from another issuer", { iss: "https://other.example.com/api/auth" }],
    ["that expired", { exp: Math.floor(Date.now() / 1000) - 60 }],
    ["that are ID tokens", { typ: "JWT" }],
    [
      "signed with another key",
      { key: generateKeyPairSync("ed25519").privateKey },
    ],
  ])("rejects tokens %s", async (_, overrides) => {
    const res = await deleteList("list", createToken(overrides));
    expect(res.status).toBe(401);
    expect(apiRequests).toEqual([]);
  });

  it("calls the API as the user who sent the request", async () => {
    const res = await deleteList("list", createToken({ sub: "alice" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Deleted list");
    expect(apiRequests).toEqual(["alice: GET list", "alice: DELETE list"]);
  });

  it("never falls back to the API key", () => {
    expect(() => karakeepClient.GET).toThrow("The API key can't be used");
  });

  it("keeps overlapping requests of different users apart", async () => {
    // Holds the API responses until both users' requests are in flight.
    const bothInFlight = Promise.withResolvers<void>();
    beforeApiResponse = () => {
      if (apiRequests.length === 2) {
        bothInFlight.resolve();
      }
      return bothInFlight.promise;
    };

    await Promise.all(
      ["alice", "bob"].map(async (sub) => {
        const res = await deleteList(`${sub}-list`, createToken({ sub }));
        expect(await res.text()).toContain(`${sub}-list`);
      }),
    );
    expect(apiRequests.sort()).toEqual([
      "alice: DELETE alice-list",
      "alice: GET alice-list",
      "bob: DELETE bob-list",
      "bob: GET bob-list",
    ]);
  });
});
