import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { isCuid } from "@paralleldrive/cuid2";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import type { RateLimitConfig } from "@karakeep/shared/ratelimiting";

import { getInMemoryDB } from "@karakeep/db/drizzle";
import {
  accounts,
  referralCodes,
  referrals,
  sessions,
  subscriptions,
  users,
  verificationTokens,
} from "@karakeep/db/schema";
import { REFERRAL_COOKIE_NAME } from "@karakeep/shared/types/referrals";

// Each test imports a fresh copy of ./auth, and in CI the first, cold import
// alone takes about as long as vitest's default 5s timeout.
vi.setConfig({ testTimeout: 30_000 });

const BASE_URL = "http://localhost:3000";

interface SentEmail {
  type: "verify" | "reset";
  email: string;
  url: string;
}

async function setup(env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("DATA_DIR", path.join(os.tmpdir(), "karakeep-auth-test"));
  vi.stubEnv("NEXTAUTH_URL", BASE_URL);
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret-test-secret-test-secret");
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }

  const db = getInMemoryDB(true);
  const sent: SentEmail[] = [];
  vi.doMock("@karakeep/db", () => ({ db }));
  vi.doMock("@karakeep/trpc/email", () => ({
    sendVerificationEmail: async (
      email: string,
      _name: string,
      url: string,
    ) => {
      sent.push({ type: "verify", email, url });
    },
    sendPasswordResetEmail: async (
      email: string,
      _name: string,
      url: string,
    ) => {
      sent.push({ type: "reset", email, url });
    },
  }));

  const afterTasks: (() => Promise<void>)[] = [];
  vi.doMock("next/server", () => ({
    after: (task: () => Promise<void>) => afterTasks.push(task),
  }));

  const { auth } = await import("./auth");

  async function call(
    endpoint: string,
    opts: {
      body?: Record<string, unknown>;
      cookie?: string;
      method?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    const res = await auth.handler(
      new Request(`${BASE_URL}/api/auth${endpoint}`, {
        method: opts.method ?? (opts.body ? "POST" : "GET"),
        headers: {
          "content-type": "application/json",
          origin: BASE_URL,
          ...(opts.cookie ? { cookie: opts.cookie } : {}),
          ...opts.headers,
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      }),
    );
    const text = await res.text();
    const json: unknown = text ? JSON.parse(text) : null;
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
    const setCookies = res.headers.getSetCookie();
    for (const task of afterTasks.splice(0)) {
      await task();
    }
    return { status: res.status, json, cookie, setCookies };
  }

  async function signUp(
    email: string,
    password = "password123",
    name = "Test User",
  ) {
    return await call("/sign-up/email", { body: { name, email, password } });
  }

  async function signIn(email: string, password = "password123") {
    return await call("/sign-in/email", { body: { email, password } });
  }

  return { auth, db, sent, call, signUp, signIn };
}

function errorCode(json: unknown) {
  if (json && typeof json === "object" && "code" in json) {
    return json.code;
  }
  return undefined;
}

function tokenFromUrl(url: string) {
  return new URL(url).searchParams.get("token") ?? "";
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@karakeep/db");
  vi.doUnmock("@karakeep/trpc/email");
  vi.doUnmock("next/server");
});

describe("better-auth configuration", () => {
  test("sign up creates a user with a credential account", async () => {
    const { db, signUp } = await setup({ FREE_QUOTA_BOOKMARK_LIMIT: "42" });

    const first = await signUp("First@Example.com", "password123", "  First ");
    expect(first.status).toBe(200);
    // Signed in right away when email verification isn't required.
    expect(first.cookie).toMatch(/session_token=.+/);
    const second = await signUp("second@example.com");
    expect(second.status).toBe(200);

    const rows = await db.query.users.findMany();
    const firstUser = rows.find((u) => u.email === "first@example.com");
    const secondUser = rows.find((u) => u.email === "second@example.com");
    expect(firstUser?.role).toBe("admin");
    expect(firstUser?.name).toBe("First");
    expect(firstUser?.bookmarkQuota).toBe(42);
    expect(firstUser?.emailVerified).toBe(false);
    expect(secondUser?.role).toBe("user");
    // New accounts open the preview, while the column default is for existing
    // accounts that predate this.
    expect(firstUser?.bookmarkClickAction).toBe("expand_bookmark_preview");

    const credential = await db.query.accounts.findFirst({
      where: eq(accounts.userId, firstUser?.id ?? ""),
    });
    expect(credential?.providerId).toBe("credential");
    expect(credential?.accountId).toBe(firstUser?.id);
    expect(credential?.password).toMatch(/^\$2[aby]\$/);

    // Ids are generated the same way as for the rest of Karakeep's tables.
    const session = await db.query.sessions.findFirst();
    for (const id of [firstUser?.id, credential?.id, session?.id]) {
      expect(isCuid(id ?? "")).toBe(true);
    }
  });

  test("sign up validates its input", async () => {
    const { db, signUp } = await setup();

    const htmlName = await signUp(
      "html@example.com",
      "password123",
      "<b>name</b>",
    );
    expect(htmlName.status).toBe(400);
    const shortPassword = await signUp("short@example.com", "short");
    expect(shortPassword.status).toBe(400);

    expect(await db.query.users.findMany()).toHaveLength(0);
  });

  test("blocked users cannot create a session until unblocked", async () => {
    const { db, signUp, signIn } = await setup();
    const email = "blocked@example.com";
    await signUp(email);
    await db.delete(sessions);
    await db.update(users).set({ blocked: true }).where(eq(users.email, email));

    const denied = await signIn(email);
    expect(denied.status).toBe(403);
    expect(denied.cookie).not.toContain("session_token=");
    expect(await db.query.sessions.findMany()).toHaveLength(0);

    await db
      .update(users)
      .set({ blocked: false })
      .where(eq(users.email, email));
    expect((await signIn(email)).status).toBe(200);
  });

  test("sign in works with legacy salted passwords", async () => {
    const { db, signIn } = await setup();
    await db.insert(users).values({
      id: "legacy",
      name: "Legacy",
      email: "legacy@example.com",
      emailVerified: true,
    });
    await db.insert(accounts).values({
      userId: "legacy",
      accountId: "legacy",
      providerId: "credential",
      password: `bcrypt-salted:abc:${await bcrypt.hash("old-password" + "abc", 4)}`,
    });

    const ok = await signIn("LEGACY@example.com", "old-password");
    expect(ok.status).toBe(200);
    const wrong = await signIn("legacy@example.com", "wrong-password");
    expect(wrong.status).toBe(401);
    expect(errorCode(wrong.json)).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  test("sign in works from an address other than NEXTAUTH_URL", async () => {
    const { signUp, call } = await setup();
    await signUp("user@example.com");
    const body = { email: "user@example.com", password: "password123" };
    const requests: Record<string, string>[] = [
      { origin: "http://192.168.1.10:3000", host: "192.168.1.10:3000" },
      {
        origin: "https://karakeep.example.com",
        host: "localhost:3000",
        "x-forwarded-host": "karakeep.example.com",
      },
    ];
    for (const headers of requests) {
      expect((await call("/sign-in/email", { body, headers })).status).toBe(
        200,
      );
    }
  });

  test("cross-origin requests and redirects are rejected", async () => {
    const { signUp, call } = await setup();
    await signUp("user@example.com");
    const crossOrigin = await call("/sign-in/email", {
      body: { email: "user@example.com", password: "password123" },
      headers: { origin: "https://evil.example.com", host: "localhost:3000" },
    });
    expect(crossOrigin.status).toBe(403);
    const redirect = await call("/sign-in/email", {
      body: {
        email: "user@example.com",
        password: "password123",
        callbackURL: "https://evil.example.com/",
      },
    });
    expect(redirect.status).toBe(403);
  });

  test("endpoints Karakeep doesn't use are rejected", async () => {
    const { db, call, signUp } = await setup();
    const { cookie } = await signUp("user@example.com");

    const postEndpoints: { endpoint: string; body: Record<string, string> }[] =
      [
        {
          endpoint: "/update-user",
          body: { name: "<img src=x onerror=alert(1)>" },
        },
        { endpoint: "/delete-user", body: {} },
        { endpoint: "/revoke-sessions", body: {} },
        { endpoint: "/unlink-account", body: { providerId: "credential" } },
        { endpoint: "/verify-password", body: { password: "password123" } },
      ];
    for (const { endpoint, body } of postEndpoints) {
      const res = await call(endpoint, { cookie, body });
      expect(res.status, endpoint).toBe(404);
    }
    for (const endpoint of [
      "/list-accounts",
      "/list-sessions",
      "/reset-password/some-token",
    ]) {
      const res = await call(endpoint, { cookie });
      expect(res.status, endpoint).toBe(404);
    }

    const user = await db.query.users.findFirst();
    expect(user?.name).toBe("Test User");
    expect(await db.query.sessions.findMany()).toHaveLength(1);
  });

  test("change password", async () => {
    const { db, call, signUp, signIn } = await setup();
    const { cookie } = await signUp("user@example.com", "old-password");
    await signIn("user@example.com", "old-password");
    expect(await db.query.sessions.findMany()).toHaveLength(2);

    const wrong = await call("/change-password", {
      cookie,
      body: { currentPassword: "nope-nope", newPassword: "new-password" },
    });
    expect(errorCode(wrong.json)).toBe("INVALID_PASSWORD");

    const ok = await call("/change-password", {
      cookie,
      body: {
        currentPassword: "old-password",
        newPassword: "new-password",
        revokeOtherSessions: true,
      },
    });
    expect(ok.status).toBe(200);
    // The other session is revoked, the current one is replaced.
    expect(await db.query.sessions.findMany()).toHaveLength(1);
    expect((await signIn("user@example.com", "old-password")).status).toBe(401);
    expect((await signIn("user@example.com", "new-password")).status).toBe(200);
  });

  test("password reset isn't available without SMTP", async () => {
    const { call, signUp } = await setup();
    await signUp("user@example.com");
    const res = await call("/request-password-reset", {
      body: { email: "user@example.com" },
    });
    expect(res.status).toBe(400);
  });
});

describe("with email verification required", () => {
  const env = {
    EMAIL_VERIFICATION_REQUIRED: "true",
    SMTP_HOST: "smtp.example.com",
    SMTP_FROM: "karakeep@example.com",
  };

  test("users must verify their email before signing in", async () => {
    const { call, sent, signUp, signIn } = await setup(env);

    const res = await call("/sign-up/email", {
      body: {
        name: "User",
        email: "user@example.com",
        password: "password123",
        callbackURL: "karakeep://signin",
      },
    });
    expect(res.status).toBe(200);
    expect(res.cookie).toBe("");

    expect(sent).toHaveLength(1);
    const verificationUrl = new URL(sent[0].url);
    expect(verificationUrl.origin + verificationUrl.pathname).toBe(
      `${BASE_URL}/verify-email`,
    );
    expect(verificationUrl.searchParams.get("email")).toBe("user@example.com");
    expect(verificationUrl.searchParams.get("redirectUrl")).toBe(
      "karakeep://signin",
    );

    // The password is checked before the verification status, so unverified
    // accounts can't be discovered with a wrong password.
    const wrongPassword = await signIn("user@example.com", "wrong-password");
    expect(wrongPassword.status).toBe(401);
    const unverified = await signIn("user@example.com");
    expect(unverified.status).toBe(403);
    expect(errorCode(unverified.json)).toBe("EMAIL_NOT_VERIFIED");

    const verified = await call(
      `/verify-email?token=${tokenFromUrl(sent[0].url)}`,
    );
    expect(verified.status).toBe(200);
    expect((await signIn("user@example.com")).status).toBe(200);

    // Signing up again with the same email doesn't reveal that it's taken.
    const duplicate = await signUp("user@example.com");
    expect(duplicate.status).toBe(200);
  });

  test("password reset", async () => {
    const { db, call, sent, signUp, signIn } = await setup(env);
    await signUp("user@example.com", "old-password");
    await call(`/verify-email?token=${tokenFromUrl(sent[0].url)}`);
    await signIn("user@example.com", "old-password");
    expect(await db.query.sessions.findMany()).toHaveLength(1);

    const requested = await call("/request-password-reset", {
      body: { email: "USER@example.com" },
    });
    expect(requested.status).toBe(200);
    const resetEmail = sent.find((e) => e.type === "reset");
    expect(resetEmail?.url).toMatch(`${BASE_URL}/reset-password?token=`);
    const token = tokenFromUrl(resetEmail?.url ?? "");

    const reset = await call("/reset-password", {
      body: { token, newPassword: "new-password" },
    });
    expect(reset.status).toBe(200);
    // Existing sessions are revoked on reset.
    expect(await db.query.sessions.findMany()).toHaveLength(0);
    expect((await signIn("user@example.com", "old-password")).status).toBe(401);
    expect((await signIn("user@example.com", "new-password")).status).toBe(200);

    const reused = await call("/reset-password", {
      body: { token, newPassword: "another-password" },
    });
    expect(errorCode(reused.json)).toBe("INVALID_TOKEN");
  });

  describe("outstanding password reset links", () => {
    async function setupWithResetLinks() {
      const ctx = await setup(env);
      const { call, db, sent, signUp } = ctx;

      async function requestReset(email: string) {
        await call("/request-password-reset", { body: { email } });
        const resetEmail = sent.at(-1);
        expect(resetEmail).toMatchObject({ type: "reset", email });
        return tokenFromUrl(resetEmail?.url ?? "");
      }
      async function reset(token: string) {
        return await call("/reset-password", {
          body: { token, newPassword: "reset-password" },
        });
      }

      await signUp("user@example.com");
      await signUp("other@example.com");
      await db.update(users).set({ emailVerified: true });
      const user = await db.query.users.findFirst({
        where: eq(users.email, "user@example.com"),
      });
      // Not a reset link, even though it belongs to the same user.
      await db.insert(verificationTokens).values({
        identifier: "something-else:token",
        value: user?.id ?? "",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const otherToken = await requestReset("other@example.com");

      async function expectUnrelatedTokensToWork() {
        expect(
          await db.query.verificationTokens.findFirst({
            where: eq(verificationTokens.identifier, "something-else:token"),
          }),
        ).toBeDefined();
        expect((await reset(otherToken)).status).toBe(200);
      }

      return { ...ctx, requestReset, reset, expectUnrelatedTokensToWork };
    }

    test("are invalidated by a newer link", async () => {
      const { requestReset, reset, expectUnrelatedTokensToWork } =
        await setupWithResetLinks();
      const older = await requestReset("user@example.com");
      const newer = await requestReset("user@example.com");

      expect(errorCode((await reset(older)).json)).toBe("INVALID_TOKEN");
      expect((await reset(newer)).status).toBe(200);
      await expectUnrelatedTokensToWork();
    });

    test("are invalidated by a password reset", async () => {
      const { db, requestReset, reset, expectUnrelatedTokensToWork } =
        await setupWithResetLinks();
      const token = await requestReset("user@example.com");
      const user = await db.query.users.findFirst({
        where: eq(users.email, "user@example.com"),
      });
      // An older link that wasn't invalidated when the newer one was issued.
      await db.insert(verificationTokens).values({
        identifier: "reset-password:leftover",
        value: user?.id ?? "",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });

      expect((await reset(token)).status).toBe(200);
      expect(errorCode((await reset("leftover")).json)).toBe("INVALID_TOKEN");
      await expectUnrelatedTokensToWork();
    });

    test("are invalidated by a password change", async () => {
      const { call, signIn, requestReset, reset, expectUnrelatedTokensToWork } =
        await setupWithResetLinks();
      const { cookie } = await signIn("user@example.com");
      const token = await requestReset("user@example.com");

      const changed = await call("/change-password", {
        cookie,
        body: {
          currentPassword: "password123",
          newPassword: "changed-password",
        },
      });
      expect(changed.status).toBe(200);
      expect(errorCode((await reset(token)).json)).toBe("INVALID_TOKEN");
      await expectUnrelatedTokensToWork();
    });
  });

  test("password reset emails are only sent to users with a password", async () => {
    const { db, call, sent } = await setup(env);
    await db.insert(users).values({
      id: "oauth",
      name: "OAuth",
      email: "oauth@example.com",
      emailVerified: true,
    });

    for (const email of ["oauth@example.com", "nobody@example.com"]) {
      const res = await call("/request-password-reset", { body: { email } });
      expect(res.status).toBe(200);
    }
    expect(sent).toHaveLength(0);
  });
});

describe("server config restrictions", () => {
  test("signups can be disabled", async () => {
    const { db, signUp, signIn } = await setup({ DISABLE_SIGNUPS: "true" });
    const res = await signUp("user@example.com");
    expect(res.status).toBe(403);
    expect(await db.query.users.findMany()).toHaveLength(0);

    await db.insert(users).values({
      id: "existing",
      name: "Existing",
      email: "existing@example.com",
      emailVerified: true,
    });
    await db.insert(accounts).values({
      userId: "existing",
      accountId: "existing",
      providerId: "credential",
      password: await bcrypt.hash("password123", 4),
    });
    expect((await signIn("existing@example.com")).status).toBe(200);
  });

  test("password auth can be disabled", async () => {
    const { call, signUp, signIn } = await setup({
      DISABLE_PASSWORD_AUTH: "true",
    });
    expect((await signUp("user@example.com")).status).toBe(403);
    expect((await signIn("user@example.com")).status).toBe(403);
    const reset = await call("/request-password-reset", {
      body: { email: "user@example.com" },
    });
    expect(reset.status).toBe(403);
  });

  test("demo mode allows signing in but not other writes", async () => {
    const { db, call, signUp, signIn } = await setup({ DEMO_MODE: "true" });
    expect((await signUp("new@example.com")).status).toBe(403);

    await db.insert(users).values({
      id: "demo",
      name: "Demo",
      email: "demo@example.com",
      emailVerified: true,
    });
    await db.insert(accounts).values({
      userId: "demo",
      accountId: "demo",
      providerId: "credential",
      password: await bcrypt.hash("password123", 4),
    });
    const signedIn = await signIn("demo@example.com");
    expect(signedIn.status).toBe(200);

    const changed = await call("/change-password", {
      cookie: signedIn.cookie,
      body: { currentPassword: "password123", newPassword: "new-password" },
    });
    expect(changed.status).toBe(403);
  });

  test("degraded mode rejects writes with a clear error", async () => {
    const { signIn } = await setup({ DEGRADED_MODE: "true" });
    const res = await signIn("user@example.com");
    expect(res.status).toBe(403);
  });

  test("turnstile is required when enabled", async () => {
    const { db, signUp } = await setup({
      TURNSTILE_SITE_KEY: "site-key",
      TURNSTILE_SECRET_KEY: "secret-key",
    });
    expect((await signUp("user@example.com")).status).toBe(400);
    expect(await db.query.users.findMany()).toHaveLength(0);
  });

  test("deleting a user removes their sessions and accounts", async () => {
    const { db, signUp } = await setup();
    await signUp("user@example.com");
    const user = await db.query.users.findFirst();
    await db.delete(users).where(eq(users.id, user?.id ?? ""));
    expect(await db.query.sessions.findMany()).toHaveLength(0);
    expect(
      await db
        .select()
        .from(accounts)
        .where(eq(accounts.userId, user?.id ?? "")),
    ).toHaveLength(0);
    expect(await db.select().from(sessions)).toHaveLength(0);
  });
});

describe("trusted origins", () => {
  const body = { email: "user@example.com", password: "password123" };
  const lanIp = {
    origin: "http://192.168.1.10:3000",
    host: "192.168.1.10:3000",
  };

  test("can be restricted to NEXTAUTH_URL", async () => {
    const { signUp, call } = await setup({ AUTH_TRUSTED_ORIGINS: "" });
    await signUp("user@example.com");
    expect(
      (await call("/sign-in/email", { body, headers: lanIp })).status,
    ).toBe(403);
    expect((await call("/sign-in/email", { body })).status).toBe(200);
  });

  test("can list extra origins", async () => {
    const { signUp, call } = await setup({
      AUTH_TRUSTED_ORIGINS:
        "https://karakeep.example.com, https://other.example.com",
    });
    await signUp("user@example.com");
    expect(
      (await call("/sign-in/email", { body, headers: lanIp })).status,
    ).toBe(403);
    const other = await call("/sign-in/email", {
      body: { ...body, callbackURL: "https://karakeep.example.com/dashboard" },
      headers: { origin: "https://other.example.com" },
    });
    expect(other.status).toBe(200);
  });
});

describe("oauth token endpoint authentication", () => {
  const ISSUER = "https://idp.example.com";

  async function signInWithOAuth(env: Record<string, string>) {
    const tokenRequests: Request[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname === "/.well-known/openid-configuration") {
          return Response.json({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/authorize`,
            token_endpoint: `${ISSUER}/token`,
            userinfo_endpoint: `${ISSUER}/userinfo`,
          });
        }
        if (url.pathname === "/token") {
          tokenRequests.push(request);
          return Response.json({ access_token: "at", token_type: "Bearer" });
        }
        if (url.pathname === "/userinfo") {
          return Response.json({
            sub: "oauth-sub",
            email: "oauth@example.com",
            email_verified: true,
            name: "OAuth User",
          });
        }
        return new Response("not found", { status: 404 });
      }),
    );
    const { auth, db } = await setup({
      OAUTH_WELLKNOWN_URL: `${ISSUER}/.well-known/openid-configuration`,
      OAUTH_CLIENT_ID: "karakeep",
      OAUTH_CLIENT_SECRET: "a+b/c=%41 d",
      ...env,
    });

    const start = await auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL },
        body: JSON.stringify({ provider: "custom", callbackURL: "/" }),
      }),
    );
    const { url } = z.object({ url: z.string() }).parse(await start.json());
    const state = new URL(url).searchParams.get("state") ?? "";
    const cookie = start.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const callback = await auth.handler(
      new Request(
        `${BASE_URL}/api/auth/callback/custom?code=the-code&state=${state}`,
        { headers: { cookie } },
      ),
    );
    return { callback, tokenRequests, db };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("defaults to basic auth with form-urlencoded credentials", async () => {
    const { callback, tokenRequests, db } = await signInWithOAuth({});
    expect(callback.headers.get("location")).toBe("/");
    expect(tokenRequests).toHaveLength(1);
    const [request] = tokenRequests;
    expect(request.headers.get("authorization")).toBe(
      `Basic ${Buffer.from("karakeep:a%2Bb%2Fc%3D%2541+d").toString("base64")}`,
    );
    const form = new URLSearchParams(await request.text());
    expect(form.has("client_secret")).toBe(false);
    expect(form.get("redirect_uri")).toBe(
      `${BASE_URL}/api/auth/callback/custom`,
    );
    expect(
      await db.query.accounts.findFirst({
        where: eq(accounts.accountId, "oauth-sub"),
      }),
    ).toBeDefined();
  });

  test("supports client_secret_post", async () => {
    const { callback, tokenRequests } = await signInWithOAuth({
      OAUTH_TOKEN_ENDPOINT_AUTH_METHOD: "client_secret_post",
    });
    expect(callback.headers.get("location")).toBe("/");
    const [request] = tokenRequests;
    expect(request.headers.get("authorization")).toBeNull();
    const form = new URLSearchParams(await request.text());
    expect(form.get("client_id")).toBe("karakeep");
    expect(form.get("client_secret")).toBe("a+b/c=%41 d");
  });

  test("public clients authenticate with PKCE only", async () => {
    const { callback, tokenRequests } = await signInWithOAuth({
      OAUTH_CLIENT_SECRET: "",
    });
    expect(callback.headers.get("location")).toBe("/");
    const [request] = tokenRequests;
    expect(request.headers.get("authorization")).toBeNull();
    const form = new URLSearchParams(await request.text());
    expect(form.get("client_id")).toBe("karakeep");
    expect(form.has("client_secret")).toBe(false);
    expect(form.get("code_verifier")).toBeTruthy();
  });
});

describe("rate limiting", () => {
  // A minimal fixed-window limiter standing in for the rate limit plugin.
  function createLimiter() {
    const counts = new Map<string, number>();
    return {
      checkRateLimit(config: RateLimitConfig, key: string) {
        const k = `${config.name}:${key}`;
        const n = (counts.get(k) ?? 0) + 1;
        counts.set(k, n);
        return n <= config.maxRequests
          ? { allowed: true as const }
          : { allowed: false as const, resetInSeconds: 60 };
      },
      reset() {
        counts.clear();
      },
      clear() {
        counts.clear();
      },
    };
  }

  async function setupWithRateLimits() {
    const limiter = createLimiter();
    vi.doMock("@karakeep/shared/ratelimiting", async (importOriginal) => ({
      ...(await importOriginal<
        typeof import("@karakeep/shared/ratelimiting")
      >()),
      getRateLimitClient: async () => limiter,
    }));
    return await setup({ RATE_LIMITING_ENABLED: "true" });
  }

  afterEach(() => {
    vi.doUnmock("@karakeep/shared/ratelimiting");
  });

  test("spoofed client-IP headers don't reset the login limit", async () => {
    const { call } = await setupWithRateLimits();
    const attempt = (i: number) =>
      call("/sign-in/email", {
        body: { email: "victim@example.com", password: `guess-${i}` },
        headers: {
          // The client rotates these; the proxy appends the real address.
          "x-client-ip": `198.51.100.${i}`,
          "x-real-ip": `198.51.100.${i}`,
          "x-forwarded-for": `198.51.100.${i}, 203.0.113.7`,
        },
      });

    for (let i = 0; i < 10; i++) {
      expect((await attempt(i)).status).toBe(401);
    }
    expect((await attempt(10)).status).toBe(429);
  });

  // 51 sign-ins, each hashing a password, can outlast the default 5s timeout on
  // slow CI runners.
  test("limits login attempts per email across client IPs", async () => {
    const { call } = await setupWithRateLimits();
    const attempt = (i: number) =>
      call("/sign-in/email", {
        body: {
          email: i % 2 ? "Victim@Example.com" : "victim@example.com",
          password: `guess-${i}`,
        },
        headers: { "x-forwarded-for": `203.0.113.${i}` },
      });

    for (let i = 0; i < 50; i++) {
      expect((await attempt(i)).status).toBe(401);
    }
    expect((await attempt(50)).status).toBe(429);
  }, 30000);

  test("limits password reset requests per email, even without an IP", async () => {
    const { call } = await setupWithRateLimits();
    const request = () =>
      call("/request-password-reset", {
        body: { email: "victim@example.com" },
      });

    // SMTP isn't configured, so allowed requests fail with 400.
    for (let i = 0; i < 5; i++) {
      expect((await request()).status).toBe(400);
    }
    expect((await request()).status).toBe(429);
  });
});

describe("referral attribution", () => {
  test("attributes referral from cookie on signup and clears the cookie", async () => {
    const { call, db } = await setup({
      STRIPE_SECRET_KEY: "sk_test_123",
      STRIPE_PUBLISHABLE_KEY: "pk_test_123",
      REFERRALS_ENABLED: "true",
    });

    // Create referrer first
    const referrerRes = await call("/sign-up/email", {
      body: {
        name: "Alice Referrer",
        email: "alice@example.com",
        password: "password1234",
      },
    });
    expect(referrerRes.status).toBe(200);
    const referrer = await db.query.users.findFirst({
      where: eq(users.email, "alice@example.com"),
    });
    expect(referrer).toBeDefined();

    await db.insert(subscriptions).values({
      userId: referrer!.id,
      stripeCustomerId: "cus_alice_cookie",
      stripeSubscriptionId: "sub_alice_cookie",
      status: "active",
      tier: "paid",
    });

    await db.insert(referralCodes).values({
      userId: referrer!.id,
      code: "K7M9P2XQ",
    });

    // Friend signs up carrying the referral cookie
    const friendRes = await call("/sign-up/email", {
      body: {
        name: "Bob Friend",
        email: "bob@example.com",
        password: "password1234",
      },
      headers: {
        cookie: `${REFERRAL_COOKIE_NAME}=K7M9P2XQ`,
      },
    });
    expect(friendRes.status).toBe(200);

    const friend = await db.query.users.findFirst({
      where: eq(users.email, "bob@example.com"),
    });
    expect(friend).toBeDefined();

    const refRow = await db.query.referrals.findFirst({
      where: eq(referrals.referredUserId, friend!.id),
    });
    expect(refRow?.referrerUserId).toBe(referrer!.id);
    expect(refRow?.status).toBe("signed_up");

    expect(
      friendRes.setCookies.some(
        (c) =>
          c.startsWith(`${REFERRAL_COOKIE_NAME}=`) && c.includes("Max-Age=0"),
      ),
    ).toBe(true);
  });

  test("ignores malformed referral cookies without breaking signup", async () => {
    const { call, db } = await setup({
      STRIPE_SECRET_KEY: "sk_test_123",
      STRIPE_PUBLISHABLE_KEY: "pk_test_123",
      REFERRALS_ENABLED: "true",
    });

    const res = await call("/sign-up/email", {
      body: {
        name: "Carol Friend",
        email: "carol@example.com",
        password: "password1234",
      },
      headers: {
        cookie: `${REFERRAL_COOKIE_NAME}=%E0%A4%A`,
      },
    });
    expect(res.status).toBe(200);

    const user = await db.query.users.findFirst({
      where: eq(users.email, "carol@example.com"),
    });
    expect(user).toBeDefined();
    const refRow = await db.query.referrals.findFirst({
      where: eq(referrals.referredUserId, user!.id),
    });
    expect(refRow).toBeUndefined();
  });

  test("attributes referral from cookie on OAuth signup and clears the cookie", async () => {
    const ISSUER = "https://idp.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname === "/.well-known/openid-configuration") {
          return Response.json({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/authorize`,
            token_endpoint: `${ISSUER}/token`,
            userinfo_endpoint: `${ISSUER}/userinfo`,
          });
        }
        if (url.pathname === "/token") {
          return Response.json({ access_token: "at", token_type: "Bearer" });
        }
        if (url.pathname === "/userinfo") {
          return Response.json({
            sub: "oauth-referred-sub",
            email: "oauth-friend@example.com",
            email_verified: true,
            name: "OAuth Friend",
          });
        }
        return new Response("not found", { status: 404 });
      }),
    );

    try {
      const { auth, call, db } = await setup({
        OAUTH_WELLKNOWN_URL: `${ISSUER}/.well-known/openid-configuration`,
        OAUTH_CLIENT_ID: "karakeep",
        OAUTH_CLIENT_SECRET: "secret",
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PUBLISHABLE_KEY: "pk_test_123",
        REFERRALS_ENABLED: "true",
      });

      const referrerRes = await call("/sign-up/email", {
        body: {
          name: "Alice Referrer",
          email: "alice-oauth@example.com",
          password: "password1234",
        },
      });
      expect(referrerRes.status).toBe(200);
      const referrer = await db.query.users.findFirst({
        where: eq(users.email, "alice-oauth@example.com"),
      });
      await db.insert(subscriptions).values({
        userId: referrer!.id,
        stripeCustomerId: "cus_alice_oauth",
        stripeSubscriptionId: "sub_alice_oauth",
        status: "active",
        tier: "paid",
      });
      await db.insert(referralCodes).values({
        userId: referrer!.id,
        code: "M8N4P9QR",
      });

      const start = await auth.handler(
        new Request(`${BASE_URL}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE_URL },
          body: JSON.stringify({ provider: "custom", callbackURL: "/" }),
        }),
      );
      const { url } = z.object({ url: z.string() }).parse(await start.json());
      const state = new URL(url).searchParams.get("state") ?? "";
      const oauthCookies = start.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");

      const callback = await auth.handler(
        new Request(
          `${BASE_URL}/api/auth/callback/custom?code=the-code&state=${state}`,
          {
            headers: {
              cookie: `${oauthCookies}; ${REFERRAL_COOKIE_NAME}=M8N4P9QR`,
            },
          },
        ),
      );
      expect(callback.status).toBe(302);

      const friend = await db.query.users.findFirst({
        where: eq(users.email, "oauth-friend@example.com"),
      });
      expect(friend).toBeDefined();
      const refRow = await db.query.referrals.findFirst({
        where: eq(referrals.referredUserId, friend!.id),
      });
      expect(refRow?.referrerUserId).toBe(referrer!.id);
      expect(refRow?.status).toBe("signed_up");

      expect(
        callback.headers
          .getSetCookie()
          .some(
            (c) =>
              c.startsWith(`${REFERRAL_COOKIE_NAME}=`) &&
              c.includes("Max-Age=0"),
          ),
      ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("mcp server", () => {
  const MCP_URL = `${BASE_URL}/mcp`;
  const REDIRECT_URI = "http://localhost:9999/callback";

  async function setupMcp() {
    const ctx = await setup({ MCP_SERVER_ENABLED: "true" });
    const { POST } = await import("@/app/mcp/route");

    function callTool(
      name: string,
      args: Record<string, unknown>,
      headers: Record<string, string>,
    ) {
      return POST(
        new Request(MCP_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...headers,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );
    }
    return { ...ctx, callTool };
  }

  async function register(call: Awaited<ReturnType<typeof setup>>["call"]) {
    // Registered the way local MCP clients do, without an application_type.
    const res = await call("/oauth2/register", {
      body: {
        client_name: "Test MCP Client",
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
    });
    expect(res.status).toBe(201);
    return z.object({ client_id: z.string() }).parse(res.json).client_id;
  }

  async function authorize(
    ctx: Awaited<ReturnType<typeof setupMcp>>,
    clientId: string,
  ) {
    const verifier = "a".repeat(64);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const url = new URL(`${BASE_URL}/api/auth/oauth2/authorize`);
    for (const [key, value] of Object.entries({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      state: "the-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: MCP_URL,
    })) {
      url.searchParams.set(key, value);
    }
    const res = await ctx.auth.handler(new Request(url));
    const location = new URL(res.headers.get("location") ?? "", BASE_URL);
    return { location, verifier };
  }

  // Signs up a user, and has them approve a new client.
  async function connect(
    ctx: Awaited<ReturnType<typeof setupMcp>>,
    email: string,
  ) {
    await ctx.signUp(email);
    const clientId = await register(ctx.call);

    const { location: login, verifier } = await authorize(ctx, clientId);
    expect(login.pathname).toBe("/signin");

    // Signing in continues the authorization, which needs the user's consent.
    const signIn = await ctx.call("/sign-in/email", {
      body: {
        email,
        password: "password123",
        oauth_query: login.search.slice(1),
      },
    });
    const { url: consentUrl } = z
      .object({ redirect: z.literal(true), url: z.string() })
      .parse(signIn.json);
    const consentPage = new URL(consentUrl, BASE_URL);
    expect(consentPage.pathname).toBe("/oauth/consent");
    // Clients that don't ask for any scope get all of them, which shouldn't
    // include the user's identity.
    expect(consentPage.searchParams.get("scope")).toBe("offline_access");

    const consent = await ctx.call("/oauth2/consent", {
      cookie: signIn.cookie,
      body: { accept: true, oauth_query: consentPage.search.slice(1) },
    });
    const callback = new URL(
      z.object({ url: z.string() }).parse(consent.json).url,
    );
    expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT_URI);
    expect(callback.searchParams.get("state")).toBe("the-state");

    const tokenRes = await ctx.auth.handler(
      new Request(`${BASE_URL}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: callback.searchParams.get("code") ?? "",
          redirect_uri: REDIRECT_URI,
          client_id: clientId,
          code_verifier: verifier,
          resource: MCP_URL,
        }),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const { access_token: token } = z
      .object({ access_token: z.string(), refresh_token: z.string() })
      .parse(await tokenRes.json());

    const user = await ctx.db.query.users.findFirst({
      where: eq(users.email, email),
    });
    return {
      userId: user?.id ?? "",
      clientId,
      authorization: `Bearer ${token}`,
    };
  }

  test("tells clients where to get an access token", async () => {
    const { callTool } = await setupMcp();
    const metadataUrl = `${BASE_URL}/.well-known/oauth-protected-resource/mcp`;
    for (const authorization of ["", "Bearer not-a-token"]) {
      const res = await callTool("get-lists", {}, { authorization });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain(
        `resource_metadata="${metadataUrl}"`,
      );
    }

    const { GET } =
      await import("@/app/.well-known/oauth-protected-resource/mcp/route");
    const metadata = await GET(new Request(metadataUrl));
    expect(await metadata.json()).toMatchObject({
      resource: MCP_URL,
      authorization_servers: [`${BASE_URL}/api/auth`],
    });
  });

  test("can be discovered through the AI catalog", async () => {
    await setupMcp();
    const { GET: getCatalog } =
      await import("@/app/.well-known/ai-catalog.json/route");
    const { GET: getCard } = await import("@/app/mcp/server-card/route");

    const catalog = await getCatalog().json();
    expect(catalog.entries).toEqual([
      {
        identifier: "urn:air:localhost:karakeep:mcp",
        type: "application/mcp-server-card+json",
        url: `${MCP_URL}/server-card`,
      },
    ]);

    const res = getCard();
    expect(res.headers.get("content-type")).toBe(catalog.entries[0].type);
    expect((await res.json()).remotes).toEqual([
      { type: "streamable-http", url: MCP_URL },
    ]);
  });

  test("isn't advertised when it's disabled", async () => {
    await setup();
    const { GET: getCatalog } =
      await import("@/app/.well-known/ai-catalog.json/route");
    const { GET: getCard } = await import("@/app/mcp/server-card/route");

    expect(getCatalog().status).toBe(404);
    expect(getCard().status).toBe(404);
  });

  test("runs tools as the user who approved the client", async () => {
    const ctx = await setupMcp();
    const connections = [
      await connect(ctx, "alice@example.com"),
      await connect(ctx, "bob@example.com"),
    ];
    for (const { authorization } of connections) {
      const res = await ctx.callTool(
        "create-list",
        { name: "From MCP", icon: "📚" },
        { authorization },
      );
      expect(await res.text()).toContain("From MCP");
    }
    const lists = await ctx.db.query.bookmarkLists.findMany();
    expect(lists.map((l) => l.userId).sort()).toEqual(
      connections.map((c) => c.userId).sort(),
    );

    // Deleting a list takes two API requests, which overlap with those of the
    // other user here. Users can't delete each other's lists.
    await Promise.all(
      connections.map(async ({ userId, authorization }) => {
        const listId = lists.find((l) => l.userId === userId)?.id;
        const res = await ctx.callTool(
          "delete-list",
          { listId },
          { authorization },
        );
        expect(await res.text()).toContain("Deleted list");
      }),
    );
    expect(await ctx.db.query.bookmarkLists.findMany()).toEqual([]);
  });

  test("suspends existing MCP access while a user is blocked", async () => {
    const ctx = await setupMcp();
    const { userId, authorization } = await connect(ctx, "user@example.com");
    const call = () => ctx.callTool("get-lists", {}, { authorization });

    await ctx.db
      .update(users)
      .set({ blocked: true })
      .where(eq(users.id, userId));
    expect((await call()).status).toBe(401);
    await ctx.db
      .update(users)
      .set({ blocked: false })
      .where(eq(users.id, userId));
    expect((await call()).status).toBe(200);
  });

  test("rejects apps as soon as the user disconnects them", async () => {
    const ctx = await setupMcp();
    const alice = await connect(ctx, "alice@example.com");
    const bob = await connect(ctx, "bob@example.com");
    const { createTrcpClientFromCtx } = await import("./api/client");
    const api = createTrcpClientFromCtx({
      user: { id: alice.userId, role: "user" },
      auth: { type: "session" },
      db: ctx.db,
      req: { ip: null },
    });
    const callAs = ({ authorization }: typeof alice) =>
      ctx.callTool("get-lists", {}, { authorization });
    expect((await callAs(alice)).status).toBe(200);

    const { apps } = await api.connectedApps.list();
    expect(apps.map((app) => app.name)).toEqual(["Test MCP Client"]);
    await api.connectedApps.disconnect({ clientId: apps[0].clientId });

    const rejected = await callAs(alice);
    expect(rejected.status).toBe(401);
    // Tells the client to ask the user to sign in again.
    expect(rejected.headers.get("www-authenticate")).toContain(
      `resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect((await callAs(bob)).status).toBe(200);
  });

  test("logs tool calls", async () => {
    const ctx = await setupMcp();
    const { userId, clientId, authorization } = await connect(
      ctx,
      "user@example.com",
    );
    const log = vi.fn();
    const logger = globalThis.__karakeepEventLogger!;
    logger.winstonLogger = { log } as unknown as typeof logger.winstonLogger;
    try {
      for (const [tool, args] of [
        ["get-lists", {}],
        ["get-list", { listId: "missing" }],
      ] as const) {
        const res = await ctx.callTool(tool, args, { authorization });
        // The response is streamed, so wait for the tool to finish.
        await res.text();
      }
    } finally {
      logger.winstonLogger = null;
    }

    const event = {
      "event.name": "mcp.tool_call",
      "event.source": "mcp",
      "user.id": userId,
      "mcp.client_id": clientId,
      duration: expect.any(Number),
    };
    expect(log.mock.calls).toEqual([
      ["info", { ...event, "mcp.tool": "get-lists" }],
      [
        "error",
        {
          ...event,
          "mcp.tool": "get-list",
          "exception.type": "string",
          "exception.message": expect.stringContaining("not found"),
        },
      ],
    ]);
  });

  test("rejects requests from other origins", async () => {
    const ctx = await setupMcp();
    const { authorization } = await connect(ctx, "user@example.com");
    const request = (origin: string) =>
      ctx.callTool("get-lists", {}, { authorization, origin });
    for (const origin of [
      "https://evil.example.com",
      "http://localhost:4000",
      "https://localhost:3000",
      "null",
    ]) {
      expect((await request(origin)).status).toBe(403);
    }
    expect((await request(BASE_URL)).status).toBe(200);
  });

  test("denying consent doesn't issue a code", async () => {
    const ctx = await setupMcp();
    await ctx.signUp("user@example.com");
    const clientId = await register(ctx.call);
    const { location: login } = await authorize(ctx, clientId);
    const signIn = await ctx.call("/sign-in/email", {
      body: {
        email: "user@example.com",
        password: "password123",
        oauth_query: login.search.slice(1),
      },
    });
    const consentPage = new URL(
      z.object({ url: z.string() }).parse(signIn.json).url,
      BASE_URL,
    );
    const consent = await ctx.call("/oauth2/consent", {
      cookie: signIn.cookie,
      body: { accept: false, oauth_query: consentPage.search.slice(1) },
    });
    const callback = new URL(
      z.object({ url: z.string() }).parse(consent.json).url,
    );
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.has("code")).toBe(false);
  });

  test("is disabled by default", async () => {
    const { call } = await setup();
    const register = await call("/oauth2/register", {
      body: { redirect_uris: [REDIRECT_URI] },
    });
    expect(register.status).toBe(404);

    const { POST } = await import("@/app/mcp/route");
    const res = await POST(new Request(MCP_URL, { method: "POST" }));
    expect(res.status).toBe(404);
    const { GET } =
      await import("@/app/.well-known/oauth-protected-resource/mcp/route");
    const metadata = await GET(
      new Request(`${BASE_URL}/.well-known/oauth-protected-resource/mcp`),
    );
    expect(metadata.status).toBe(404);
  });
});
