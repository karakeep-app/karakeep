import { execFile, execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";

import { createKarakeepClient } from "@karakeep/sdk";

import { createTestUser } from "../../utils/api";

// Runs the iOS share extension's own API client against the server.
//
// If a server change breaks these, it most likely also breaks the extensions
// that people already have installed. Prefer changing the server over updating
// KarakeepAPI.swift to match.

const CLIENT_SOURCE = path.join(
  __dirname,
  "../../../../apps/mobile/plugins/share-extension/ShareExtension/KarakeepAPI.swift",
);
const PDF_FIXTURE = path.join(__dirname, "../../fixtures/test.pdf");

function hasSwift() {
  try {
    execFileSync("swiftc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

interface SavedBookmark {
  id: string;
  alreadyExisted: boolean;
  favourited: boolean;
  note: string;
  tags: string[];
}

interface List {
  id: string;
  name: string;
  icon: string;
  parentId: string;
  canAddBookmarks: boolean;
}

// Swift is optional locally, but CI must never skip these.
describe.skipIf(!process.env.CI && !hasSwift())("Share extension", () => {
  const address = `http://localhost:${inject("karakeepPort")}`;
  let buildDir: string;
  let apiKey: string;
  let server: ReturnType<typeof createKarakeepClient>;

  async function extension<T = Record<string, never>>(...args: string[]) {
    const { stdout } = await promisify(execFile)(
      path.join(buildDir, "client"),
      [address, apiKey, ...args],
    );
    return JSON.parse(stdout) as T;
  }

  async function getBookmark(bookmarkId: string) {
    const { data } = await server.GET("/bookmarks/{bookmarkId}", {
      params: { path: { bookmarkId } },
    });
    return data!;
  }

  beforeAll(() => {
    buildDir = fs.mkdtempSync(path.join(os.tmpdir(), "karakeep-share-"));
    execFileSync(
      "swiftc",
      [
        path.join(__dirname, "main.swift"),
        CLIENT_SOURCE,
        "-module-cache-path",
        path.join(buildDir, "modules"),
        "-o",
        path.join(buildDir, "client"),
      ],
      { stdio: "inherit" },
    );
  }, 120000);

  afterAll(() => {
    fs.rmSync(buildDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    apiKey = await createTestUser();
    server = createKarakeepClient({
      baseUrl: `${address}/api/v1/`,
      headers: {
        "Content-Type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
    });
  });

  it("saves a link, and recognizes it the second time", async () => {
    const url = "https://example.com/share-extension";
    const saved = await extension<SavedBookmark>("save-link", url);
    expect(saved).toEqual({
      id: expect.any(String),
      alreadyExisted: false,
      favourited: false,
      note: "",
      tags: [],
    });
    expect(await getBookmark(saved.id)).toMatchObject({
      source: "mobile",
      content: { type: "link", url },
    });

    expect(await extension("favourite", saved.id)).toEqual({});
    expect(await extension("note", saved.id, "Read later")).toEqual({});
    expect(await extension("attach-tag", saved.id, "reading")).toEqual({});

    // The extension shows what the existing bookmark already has.
    expect(await extension("save-link", url)).toEqual({
      id: saved.id,
      alreadyExisted: true,
      favourited: true,
      note: "Read later",
      tags: ["reading"],
    });
  });

  it("saves text", async () => {
    const saved = await extension<SavedBookmark>("save-text", "A quote");
    expect(saved.alreadyExisted).toBe(false);
    expect((await getBookmark(saved.id)).content).toMatchObject({
      type: "text",
      text: "A quote",
    });
  });

  it("uploads a file", async () => {
    const saved = await extension<SavedBookmark>(
      "save-file",
      PDF_FIXTURE,
      "Report.pdf",
      "application/pdf",
    );
    expect(saved.alreadyExisted).toBe(false);
    const { content } = await getBookmark(saved.id);
    expect(content).toMatchObject({
      type: "asset",
      assetType: "pdf",
      fileName: "Report.pdf",
      size: fs.statSync(PDF_FIXTURE).size,
    });
  });

  it("attaches, finds and detaches tags", async () => {
    const { id } = await extension<SavedBookmark>("save-text", "Tagged");
    expect(await extension("attach-tag", id, "recipes")).toEqual({});
    expect(await extension("attach-tag", id, "travel")).toEqual({});
    expect(await extension("attach-tag", id, "C++")).toEqual({});
    expect((await extension<string[]>("tags", "")).sort()).toEqual([
      "C++",
      "recipes",
      "travel",
    ]);
    expect(await extension("tags", "reci")).toEqual(["recipes"]);
    expect(await extension("tags", "C++")).toEqual(["C++"]);

    expect(await extension("detach-tag", id, "recipes")).toEqual({});
    expect((await getBookmark(id)).tags.map((tag) => tag.name).sort()).toEqual([
      "C++",
      "travel",
    ]);
  });

  it("adds to and removes from lists", async () => {
    const { data: parent } = await server.POST("/lists", {
      body: { name: "Projects", icon: "🚀" },
    });
    const { data: child } = await server.POST("/lists", {
      body: { name: "Kitchen", icon: "🍳", parentId: parent!.id },
    });
    await server.POST("/lists", {
      body: {
        name: "Favourites",
        icon: "⭐",
        type: "smart",
        query: "is:fav",
      },
    });

    const lists = await extension<List[]>("lists");
    expect(lists).toHaveLength(3);
    expect(lists).toContainEqual({
      id: child!.id,
      name: "Kitchen",
      icon: "🍳",
      parentId: parent!.id,
      canAddBookmarks: true,
    });
    expect(lists.find((list) => list.name === "Favourites")).toMatchObject({
      canAddBookmarks: false,
    });

    const { id } = await extension<SavedBookmark>("save-text", "Listed");
    expect(await extension("add-to-list", id, child!.id)).toEqual({});
    expect(
      (await extension<List[]>("lists-of", id)).map((list) => list.id),
    ).toEqual([child!.id]);

    expect(await extension("remove-from-list", id, child!.id)).toEqual({});
    expect(await extension("lists-of", id)).toEqual([]);
  });

  it("tells being signed out apart from other errors", async () => {
    expect(await extension("save-link", "not a link")).toEqual({
      error: expect.stringMatching(/^rejected/),
    });
    apiKey = "invalid";
    expect(await extension("lists")).toEqual({ error: "unauthorized" });
  });
});
