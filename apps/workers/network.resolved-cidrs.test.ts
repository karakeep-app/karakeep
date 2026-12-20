import { beforeEach, describe, expect, test, vi } from "vitest";

const dnsState = vi.hoisted(() => ({
  resolve4: vi.fn<(hostname: string) => Promise<string[]>>(),
  resolve6: vi.fn<(hostname: string) => Promise<string[]>>(),
}));

vi.mock("@karakeep/shared/config", () => ({
  default: {
    allowedInternalHostnames: undefined,
    allowedResolvedCidrs: ["198.18.0.0/15", "2001:2::/48"],
    crawler: { ipValidation: { dnsResolverTimeoutSec: 1 } },
    proxy: { httpProxy: undefined, httpsProxy: undefined, noProxy: undefined },
  },
}));

vi.mock("node:dns/promises", () => ({
  default: {
    Resolver: class {
      resolve4 = dnsState.resolve4;
      resolve6 = dnsState.resolve6;
    },
  },
}));

import { createPinnedLookup, validateUrl } from "./network";

function lookup(
  addresses: string[],
  hostname: string,
  options: { family?: number | string; all?: boolean } = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const pinned = createPinnedLookup(addresses);
    pinned(
      hostname,
      options as never,
      ((err: Error | null, address: unknown, family?: number) => {
        if (err) {
          reject(err);
        } else {
          resolve(options.all ? address : { address, family });
        }
      }) as never,
    );
  });
}

describe("validateUrl resolved CIDR exceptions", () => {
  beforeEach(() => {
    dnsState.resolve4.mockReset();
    dnsState.resolve6.mockReset();
    dnsState.resolve4.mockResolvedValue([]);
    dnsState.resolve6.mockResolvedValue([]);
  });

  test("allows a DNS answer inside CRAWLER_ALLOWED_RESOLVED_CIDRS", async () => {
    dnsState.resolve4.mockResolvedValue(["198.18.0.1"]);

    const result = await validateUrl("http://allowed-a.example", false);

    expect(result).toMatchObject({
      ok: true,
      resolvedAddresses: ["198.18.0.1"],
    });
  });

  test("allows an IPv6 DNS answer inside CRAWLER_ALLOWED_RESOLVED_CIDRS", async () => {
    dnsState.resolve6.mockResolvedValue(["2001:2::1"]);

    const result = await validateUrl("http://allowed-aaaa.example", false);

    expect(result).toMatchObject({
      ok: true,
      resolvedAddresses: ["2001:2::1"],
    });
  });

  test("allows a public DNS answer alongside an allowed range", async () => {
    dnsState.resolve4.mockResolvedValue(["93.184.216.34", "198.18.0.1"]);

    const result = await validateUrl("http://mixed-public.example", false);

    expect(result.ok).toBe(true);
  });

  test("rejects the whole answer when an allowed range mixes with a private address", async () => {
    dnsState.resolve4.mockResolvedValue(["198.18.0.1", "10.0.0.1"]);

    const result = await validateUrl("http://mixed-private.example", false);

    expect(result).toMatchObject({
      ok: false,
      reason:
        "Refusing to access disallowed resolved address 10.0.0.1 for host mixed-private.example",
    });
  });

  test("rejects the whole answer when an allowed range mixes with an out-of-pool ULA address", async () => {
    dnsState.resolve6.mockResolvedValue(["2001:2::1", "fd00::1"]);

    const result = await validateUrl("http://mixed-ula.example", false);

    expect(result).toMatchObject({
      ok: false,
      reason:
        "Refusing to access disallowed resolved address fd00::1 for host mixed-ula.example",
    });
  });

  test("still rejects an out-of-pool ULA address on its own", async () => {
    dnsState.resolve6.mockResolvedValue(["fc00::1"]);

    const result = await validateUrl("http://out-of-pool.example", false);

    expect(result.ok).toBe(false);
  });

  test("still rejects IP literals inside the allowed ranges", async () => {
    expect((await validateUrl("http://198.18.0.1", false)).ok).toBe(false);
    expect((await validateUrl("http://[2001:2::1]", false)).ok).toBe(false);
  });
});

describe("createPinnedLookup with resolved CIDR exceptions", () => {
  test("keeps allowed DNS answers and drops forbidden ones", async () => {
    await expect(
      lookup(["198.18.0.1", "10.0.0.1"], "pinned-v4.example"),
    ).resolves.toEqual({ address: "198.18.0.1", family: 4 });
  });

  test("keeps an allowed IPv6 DNS answer", async () => {
    await expect(lookup(["2001:2::1"], "pinned-v6.example")).resolves.toEqual({
      address: "2001:2::1",
      family: 6,
    });
  });
});
