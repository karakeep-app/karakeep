import { execFileSync } from "child_process";
import * as path from "path";
import { fileURLToPath } from "url";
import { assert, describe, expect, inject, it } from "vitest";

import { createKarakeepClient } from "@karakeep/sdk";

import { createTestUser } from "../../utils/api";
import { waitUntil } from "../../utils/general";

// The directory holding the e2e docker-compose.yml.
const composeDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function getLandlockLogs(service: string): string {
  return execFileSync("docker", ["compose", "logs", service], {
    cwd: composeDir,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  })
    .split("\n")
    .filter((line) => line.includes("[Landlock]"))
    .join("\n");
}

// "web" runs the workers as root, and "sandbox" (which web-remote sends its
// crawls to) as the node user.
describe.each([
  { service: "web", port: inject("karakeepPort") },
  { service: "sandbox", port: inject("karakeepRemotePort") },
])("Parsers' file access ($service)", ({ service, port }) => {
  it("is restricted with Landlock", async () => {
    const apiKey = await createTestUser(undefined, String(port));
    const client = createKarakeepClient({
      baseUrl: `http://localhost:${port}/api/v1/`,
      headers: {
        "Content-Type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
    });
    const { data: bookmark } = await client.POST("/bookmarks", {
      body: { type: "link", url: "http://nginx:80/hello.html" },
    });
    assert(bookmark);

    // The workers check that the restrictions work before the first parse, and
    // log the outcome.
    await waitUntil(
      async () => getLandlockLogs(service) !== "",
      "The workers log whether Landlock works",
      60000,
    );
    const logs = getLandlockLogs(service);
    expect(logs).toContain("The parsers run with restricted file access.");
    expect(logs).not.toContain("Couldn't restrict");
  });
});
