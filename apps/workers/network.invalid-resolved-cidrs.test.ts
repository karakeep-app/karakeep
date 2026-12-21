import { describe, expect, test, vi } from "vitest";

vi.mock("@karakeep/shared/config", () => ({
  default: {
    allowedInternalHostnames: undefined,
    allowedResolvedCidrs: ["198.18.0.0/33"],
    crawler: { ipValidation: { dnsResolverTimeoutSec: 1 } },
    proxy: { httpProxy: undefined, httpsProxy: undefined, noProxy: undefined },
  },
}));

describe("resolved CIDR allowlist validation", () => {
  test("refuses malformed CIDR entries instead of ignoring them", async () => {
    vi.resetModules();

    await expect(import("./network")).rejects.toThrow(
      "Invalid CIDR in CRAWLER_ALLOWED_RESOLVED_CIDRS: 198.18.0.0/33",
    );
  });
});
