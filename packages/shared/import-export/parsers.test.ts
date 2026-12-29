import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseImportFile, parseImportFiles } from "./parsers";

describe("parseNetscapeBookmarkFile", () => {
  it("parses a simple bookmark file with single bookmark", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://example.com" ADD_DATE="1234567890">Example Site</A>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      title: "Example Site",
      content: {
        type: "link",
        url: "https://example.com",
      },
      tags: [],
      addDate: 1234567890,
      paths: [[]],
    });
  });

  it("parses bookmarks with tags", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://example.com" ADD_DATE="1234567890" TAGS="tag1,tag2,tag3">Example Site</A>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].tags).toEqual(["tag1", "tag2", "tag3"]);
  });

  it("parses bookmarks in nested folders", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1234567890" LAST_MODIFIED="1234567891">Folder1</H3>
    <DL><p>
        <DT><H3 ADD_DATE="1234567892" LAST_MODIFIED="1234567893">Folder2</H3>
        <DL><p>
            <DT><A HREF="https://example.com" ADD_DATE="1234567894">Nested Bookmark</A>
        </DL><p>
    </DL><p>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      title: "Nested Bookmark",
      content: {
        type: "link",
        url: "https://example.com",
      },
      paths: [["Folder1", "Folder2"]],
    });
  });

  it("handles empty folder names by replacing with 'Unnamed'", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1234567890" LAST_MODIFIED="1234567891">Named Folder</H3>
    <DL><p>
        <DT><H3 ADD_DATE="1234567892" LAST_MODIFIED="0"></H3>
        <DL><p>
            <DT><A HREF="https://example.com" ADD_DATE="1234567894">Bookmark</A>
        </DL><p>
    </DL><p>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].paths).toEqual([["Named Folder", "Unnamed"]]);
  });

  it("parses multiple bookmarks in different folders", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1234567890">Tech</H3>
    <DL><p>
        <DT><A HREF="https://github.com" ADD_DATE="1234567891">GitHub</A>
        <DT><A HREF="https://stackoverflow.com" ADD_DATE="1234567892">Stack Overflow</A>
    </DL><p>
    <DT><H3 ADD_DATE="1234567893">News</H3>
    <DL><p>
        <DT><A HREF="https://news.ycombinator.com" ADD_DATE="1234567894">Hacker News</A>
    </DL><p>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(3);

    expect(result[0]).toMatchObject({
      title: "GitHub",
      content: { type: "link", url: "https://github.com" },
      paths: [["Tech"]],
    });

    expect(result[1]).toMatchObject({
      title: "Stack Overflow",
      content: { type: "link", url: "https://stackoverflow.com" },
      paths: [["Tech"]],
    });

    expect(result[2]).toMatchObject({
      title: "Hacker News",
      content: { type: "link", url: "https://news.ycombinator.com" },
      paths: [["News"]],
    });
  });

  it("parses bookmarks at root level (no folders)", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://example1.com" ADD_DATE="1234567890">Bookmark 1</A>
    <DT><A HREF="https://example2.com" ADD_DATE="1234567891">Bookmark 2</A>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(2);
    expect(result[0].paths).toEqual([[]]);
    expect(result[1].paths).toEqual([[]]);
  });

  it("handles deeply nested folder structures", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3>Level1</H3>
    <DL><p>
        <DT><H3>Level2</H3>
        <DL><p>
            <DT><H3>Level3</H3>
            <DL><p>
                <DT><H3>Level4</H3>
                <DL><p>
                    <DT><A HREF="https://example.com" ADD_DATE="1234567890">Deep Bookmark</A>
                </DL><p>
            </DL><p>
        </DL><p>
    </DL><p>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].paths).toEqual([["Level1", "Level2", "Level3", "Level4"]]);
  });

  it("deduplicates bookmarks with the same URL", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3>Folder1</H3>
    <DL><p>
        <DT><A HREF="https://example.com" ADD_DATE="1234567890" TAGS="tag1">First Instance</A>
    </DL><p>
    <DT><H3>Folder2</H3>
    <DL><p>
        <DT><A HREF="https://example.com" ADD_DATE="1234567891" TAGS="tag2">Second Instance</A>
    </DL><p>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      content: { type: "link", url: "https://example.com" },
      tags: ["tag1", "tag2"],
      addDate: 1234567890, // Should keep the earlier date
    });
    expect(result[0].paths).toHaveLength(2);
    expect(result[0].paths).toContainEqual(["Folder1"]);
    expect(result[0].paths).toContainEqual(["Folder2"]);
  });

  it("merges notes from duplicate bookmarks", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://example.com" ADD_DATE="1234567890">Bookmark</A>
    <DD>First note
    <DT><A HREF="https://example.com" ADD_DATE="1234567891">Bookmark</A>
    <DD>Second note
</DL><p>`;

    // Note: The current parser doesn't extract DD notes, but this test
    // documents the expected behavior if/when DD parsing is added
    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].content).toMatchObject({
      type: "link",
      url: "https://example.com",
    });
  });

  it("handles bookmarks without ADD_DATE attribute", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://example.com">No Date Bookmark</A>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].addDate).toBeUndefined();
  });

  it("handles bookmarks without HREF attribute", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A ADD_DATE="1234567890">No URL Bookmark</A>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].content).toBeUndefined();
  });

  it("handles mixed structure with folders and root-level bookmarks", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><A HREF="https://root1.com" ADD_DATE="1234567890">Root Bookmark 1</A>
    <DT><H3>Folder</H3>
    <DL><p>
        <DT><A HREF="https://folder1.com" ADD_DATE="1234567891">Folder Bookmark</A>
    </DL><p>
    <DT><A HREF="https://root2.com" ADD_DATE="1234567892">Root Bookmark 2</A>
</DL><p>`;

    const parsed = parseImportFile("html", html);

    const result = parsed.bookmarks;

    expect(result).toHaveLength(3);
    expect(result[0]).toMatchObject({
      title: "Root Bookmark 1",
      paths: [[]],
    });
    expect(result[1]).toMatchObject({
      title: "Folder Bookmark",
      paths: [["Folder"]],
    });
    expect(result[2]).toMatchObject({
      title: "Root Bookmark 2",
      paths: [[]],
    });
  });

  it("throws error for non-Netscape bookmark files", () => {
    const html = `<html>
<head><title>Not a bookmark file</title></head>
<body>Just a regular HTML file</body>
</html>`;

    expect(() => parseImportFile("html", html)).toThrow(
      "The uploaded html file does not seem to be a bookmark file",
    );
  });
});

describe("parseLinkwardenBookmarkFile", () => {
  const fixture = fs.readFileSync(
    path.join(__dirname, "fixtures/linkwarden-export.json"),
    "utf-8",
  );

  it("parses collections with nested hierarchy into paths", () => {
    const result = parseImportFile("linkwarden", fixture);

    // 6 links total, but example.com appears in two collections so deduped to 5
    expect(result.bookmarks).toHaveLength(5);

    // Root-level collection
    expect(result.bookmarks[0]).toMatchObject({
      title: "GitHub",
      content: { type: "link", url: "https://github.com" },
      tags: ["dev"],
      addDate: new Date("2025-01-01T00:00:00.000Z").getTime() / 1000,
      paths: [["Tech"]],
    });

    // Nested one level deep
    expect(result.bookmarks[1]).toMatchObject({
      title: "React",
      content: { type: "link", url: "https://react.dev" },
      tags: ["js", "ui"],
      paths: [["Tech", "Frontend"]],
    });

    // Nested two levels deep
    expect(result.bookmarks[2]).toMatchObject({
      title: "Next.js",
      content: { type: "link", url: "https://nextjs.org" },
      tags: [],
      paths: [["Tech", "Frontend", "Frameworks"]],
    });

    // Another root-level collection
    expect(result.bookmarks[3]).toMatchObject({
      title: "Hacker News",
      content: { type: "link", url: "https://news.ycombinator.com" },
      tags: ["news"],
      paths: [["News"]],
    });
  });

  it("deduplicates bookmarks across collections and merges metadata", () => {
    const result = parseImportFile("linkwarden", fixture);

    // example.com appears in both "Work" and "Personal" collections
    const example = result.bookmarks.find(
      (b) =>
        b.content?.type === "link" && b.content.url === "https://example.com",
    )!;
    expect(example.tags).toEqual(["work", "personal"]);
    expect(example.paths).toEqual([["Work"], ["Personal"]]);
    // Should keep the earlier date
    expect(example.addDate).toEqual(
      new Date("2025-01-01T00:00:00.000Z").getTime() / 1000,
    );
  });
});

describe("parseKarakeepBookmarkFile", () => {
  it("keeps distinct identities for duplicate sibling list names", () => {
    const json = JSON.stringify({
      lists: [
        {
          id: "parent",
          name: "Projects",
          description: null,
          icon: "📁",
          type: "manual",
          query: null,
          parentId: null,
        },
        {
          id: "child-1",
          name: "Inbox",
          description: null,
          icon: "📁",
          type: "manual",
          query: null,
          parentId: "parent",
        },
        {
          id: "child-2",
          name: "Inbox",
          description: null,
          icon: "📁",
          type: "manual",
          query: null,
          parentId: "parent",
        },
      ],
      bookmarks: [
        {
          createdAt: 123,
          title: "One",
          tags: [],
          lists: ["child-1"],
          content: { type: "link", url: "https://one.example" },
          note: null,
          archived: false,
        },
        {
          createdAt: 456,
          title: "Two",
          tags: [],
          lists: ["child-2"],
          content: { type: "link", url: "https://two.example" },
          note: null,
          archived: false,
        },
      ],
    });

    const result = parseImportFile("karakeep", json);

    expect(result.lists).toEqual([
      {
        externalId: "parent",
        name: "Projects",
        icon: "📁",
        description: undefined,
        parentExternalId: null,
        type: "manual",
      },
      {
        externalId: "child-1",
        name: "Inbox",
        icon: "📁",
        description: undefined,
        parentExternalId: "parent",
        type: "manual",
      },
      {
        externalId: "child-2",
        name: "Inbox",
        icon: "📁",
        description: undefined,
        parentExternalId: "parent",
        type: "manual",
      },
    ]);

    expect(result.bookmarks).toHaveLength(2);
    expect(result.bookmarks[0].listExternalIds).toEqual(["child-1"]);
    expect(result.bookmarks[1].listExternalIds).toEqual(["child-2"]);
  });

  it("preserves smart list query metadata", () => {
    const json = JSON.stringify({
      lists: [
        {
          id: "manual",
          name: "Manual",
          description: null,
          icon: "📁",
          type: "manual",
          query: null,
          parentId: null,
        },
        {
          id: "smart",
          name: "Smart",
          description: "Smart list description",
          icon: "⚡",
          type: "smart",
          query: "tag:read-later",
          parentId: null,
        },
      ],
      bookmarks: [
        {
          createdAt: 123,
          title: "One",
          tags: [],
          lists: ["manual", "smart"],
          content: { type: "link", url: "https://one.example" },
          note: null,
          archived: false,
        },
      ],
    });

    const result = parseImportFile("karakeep", json);

    expect(result.lists).toContainEqual({
      externalId: "smart",
      name: "Smart",
      icon: "⚡",
      description: "Smart list description",
      parentExternalId: null,
      type: "smart",
      query: "tag:read-later",
    });
    expect(result.bookmarks[0].listExternalIds).toEqual(["manual"]);
  });
});

describe("parseInstapaperBookmarkFile", () => {
  it("maps Archive folder to archived flag, Unread to no paths, and custom folders to paths", () => {
    const csv = [
      "URL,Title,Selection,Folder,Timestamp,Tags",
      "https://archived.example,Archived Article,,Archive,1700000000,[]",
      "https://unread.example,Unread Article,,Unread,1700000001,[]",
      "https://custom.example,Custom Article,,Reading List,1700000002,[]",
    ].join("\n");

    const result = parseImportFile("instapaper", csv);

    expect(result.bookmarks).toHaveLength(3);

    // Archive folder -> archived: true, no paths
    expect(result.bookmarks[0]).toMatchObject({
      title: "Archived Article",
      content: { type: "link", url: "https://archived.example" },
      archived: true,
      paths: [],
    });

    // Unread folder -> not archived, no paths
    expect(result.bookmarks[1]).toMatchObject({
      title: "Unread Article",
      content: { type: "link", url: "https://unread.example" },
      archived: false,
      paths: [],
    });

    // Custom folder -> not archived, folder as single-element path
    expect(result.bookmarks[2]).toMatchObject({
      title: "Custom Article",
      content: { type: "link", url: "https://custom.example" },
      archived: false,
      paths: [["Reading List"]],
    });
  });
});

describe("parsePocketBookmarkFile", () => {
  it("sets archived true for items with status archive", () => {
    const csv = `title,url,time_added,tags,status\nTest,https://example.com,1234567890,,archive`;
    const result = parseImportFile("pocket", csv);
    expect(result.bookmarks[0].archived).toBe(true);
  });
  it("sets archived false for items with status unread", () => {
    const csv = `title,url,time_added,tags,status\nTest,https://example.com,1234567890,,unread`;
    const result = parseImportFile("pocket", csv);
    expect(result.bookmarks[0].archived).toBeFalsy();
  });
});

describe("parseReadwiseReaderBookmarkFile", () => {
  it("parses a Readwise Reader CSV file with multiple items", () => {
    const csv = `Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen
"Example Site","https://example.com","id1","['tag1','tag2']","2026-03-14 23:55:23.291000+00:00","0","new","True"
"Example Tag less Site","https://notags.com","id2",,"2026-03-14 23:55:23.291000+00:00","100","new","True"
"Archived Site","https://archived.com","id3",['tag1'],"2026-03-14 23:55:23.291000+00:00","100","archive","True"`;

    const parsed = parseImportFile("readwise-reader", csv);
    const result = parsed.bookmarks;

    expect(result).toHaveLength(3);

    expect(result[0]).toMatchObject({
      title: "Example Site",
      content: {
        type: "link",
        url: "https://example.com",
      },
      tags: ["tag1", "tag2"],
      addDate: 1773532523.291,
      archived: false,
    });

    expect(result[1]).toMatchObject({
      title: "Example Tag less Site",
      content: {
        type: "link",
        url: "https://notags.com",
      },
      tags: [],
      addDate: 1773532523.291,
      archived: false,
    });

    expect(result[2]).toMatchObject({
      title: "Archived Site",
      content: {
        type: "link",
        url: "https://archived.com",
      },
      tags: ["tag1"],
      addDate: 1773532523.291,
      archived: true,
    });
  });
  it("filters out feed items", () => {
    const csv = `Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen
"Feed Item","https://feed.com","id1",,"2026-03-14 23:55:23.291000+00:00","0","feed","True"
"Normal Item","https://normal.com","id2",,"2026-03-14 23:55:23.291000+00:00","0","new","True"`;

    const parsed = parseImportFile("readwise-reader", csv);
    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Normal Item");
  });

  it("handles invalid JSON in DocumentTags", () => {
    const csv = `Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen
"Invalid Tags","https://invalid.com","id1","not-json","2026-03-14 23:55:23.291000+00:00","0","new","True"`;

    const parsed = parseImportFile("readwise-reader", csv);
    const result = parsed.bookmarks;

    expect(result).toHaveLength(1);
    expect(result[0].tags).toEqual([]);
  });

  it("handles empty URL", () => {
    const csv = `Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen
"No URL","","id1",,"2026-03-14 23:55:23.291000+00:00","0","new","True"`;

    const parsed = parseImportFile("readwise-reader", csv);
    const result = parsed.bookmarks;

    expect(result).toHaveLength(0);
  });

  it("throws error for invalid Readwise Reader CSV", () => {
    const csv = `Title,Url,Id
"Missing Columns","https://missing.com","id1"`;

    expect(() => parseImportFile("readwise-reader", csv)).toThrow(
      "CSV file contains an invalid Readwise Reader bookmark file",
    );
  });

  it("handles complex tag formatting in Readwise Reader CSV", () => {
    const csv = `Title,URL,ID,Document tags,Saved date,Reading progress,Location,Seen
"Single Tag","https://single.com","id1",['test'],"2026-03-14 23:55:23.291000+00:00","0","new","True"
"Complex Tags","https://complex.com","id2","['test', 'test2', ""it's crazy""]","2026-03-14 23:55:23.291000+00:00","0","new","True"
"Escaped Quotes","https://escaped.com","id3","['tag\\'s', 'another']","2026-03-14 23:55:23.291000+00:00","0","new","True"
"Empty Tags","https://empty.com","id4",,"2026-03-14 23:55:23.291000+00:00","0","new","True"`;

    const parsed = parseImportFile("readwise-reader", csv);
    const result = parsed.bookmarks;

    expect(result).toHaveLength(4);
    expect(result[0].tags).toEqual(["test"]);
    expect(result[1].tags).toEqual(["test", "test2", "it's crazy"]);
    expect(result[2].tags).toEqual(["tag's", "another"]);
    expect(result[3].tags).toEqual([]);
  });
});

describe("parseOneTabFile", () => {
  it("parses URL | Title lines", () => {
    const txt = `https://example.com | Example Site
https://github.com | GitHub`;
    const { bookmarks } = parseImportFile("onetab", txt);
    expect(bookmarks).toHaveLength(2);
    expect(bookmarks[0]).toMatchObject({
      title: "Example Site",
      content: { type: "link", url: "https://example.com" },
    });
    expect(bookmarks[0].tags).toEqual([]);
    expect(bookmarks[0].paths).toEqual([]);
    expect(bookmarks[1]).toMatchObject({
      title: "GitHub",
      content: { type: "link", url: "https://github.com" },
    });
    expect(bookmarks[1].tags).toEqual([]);
    expect(bookmarks[1].paths).toEqual([]);
  });

  it("parses plain URL lines without a title", () => {
    const txt = `https://example.com`;
    const { bookmarks } = parseImportFile("onetab", txt);
    expect(bookmarks).toHaveLength(1);
    expect(bookmarks[0].title).toBe("");
    expect(bookmarks[0].content).toMatchObject({
      type: "link",
      url: "https://example.com",
    });
  });

  it("skips non-URL lines and empty lines", () => {
    const txt = `Sat Feb 18 2023 10:30:00 GMT+0000
https://example.com | Example

not a url at all
https://github.com | GitHub`;
    const { bookmarks } = parseImportFile("onetab", txt);
    expect(bookmarks).toHaveLength(2);
  });

  it("deduplicates repeated URLs", () => {
    const txt = `https://example.com | Example
https://example.com | Example`;
    const { bookmarks } = parseImportFile("onetab", txt);
    expect(bookmarks).toHaveLength(1);
  });
});

describe("parseInstagramSavedFile", () => {
  // Real exports are localized (labels like "Caption" appear in the
  // account's language), so this fixture deliberately uses a non-English
  // label to prove parsing doesn't depend on it.
  it("extracts reels and posts regardless of localized labels", () => {
    const html = `<html><body><main>
      <div class="entry">
        <table><tr><td>URL<div><a target="_blank" href="https://www.instagram.com/reel/AbCdEfGhIj1/">https://www.instagram.com/reel/AbCdEfGhIj1/</a></div></td></tr>
        <tr><td>Untertitel</td><td>ein lustiges video #test</td></tr></table>
      </div>
      <div class="entry">
        <table><tr><td>URL<div><a target="_blank" href="https://www.instagram.com/p/ZyXwVuTsRq2/">https://www.instagram.com/p/ZyXwVuTsRq2/</a></div></td></tr></table>
      </div>
    </main></body></html>`;

    const { bookmarks } = parseImportFile("instagram-saved", html);

    expect(bookmarks).toHaveLength(2);
    expect(bookmarks[0]).toMatchObject({
      title: "",
      content: {
        type: "link",
        url: "https://www.instagram.com/reel/AbCdEfGhIj1/",
      },
      tags: [],
      paths: [["Instagram Saved"]],
    });
    expect(bookmarks[1]).toMatchObject({
      content: {
        type: "link",
        url: "https://www.instagram.com/p/ZyXwVuTsRq2/",
      },
      tags: [],
      paths: [["Instagram Saved"]],
    });
  });

  it("deduplicates repeated links to the same post", () => {
    const html = `<html><body>
      <a href="https://www.instagram.com/reel/AbCdEfGhIj1/">link</a>
      <a href="https://www.instagram.com/reel/AbCdEfGhIj1/">same link again</a>
    </body></html>`;

    const { bookmarks } = parseImportFile("instagram-saved", html);
    expect(bookmarks).toHaveLength(1);
  });

  it("throws a descriptive error when no saved posts are found", () => {
    const html = `<html><body><p>No saved posts here.</p></body></html>`;
    expect(() => parseImportFile("instagram-saved", html)).toThrow(
      /No saved Instagram posts or reels/,
    );
  });

  it("puts posts in the lists of their collections", () => {
    const post = (path: string) =>
      `<div><table><tr><td colspan="2">URL<div><a href="https://www.instagram.com/${path}/">link</a></div></td></tr>
      <tr><td>Caption</td><td>a caption</td></tr></table></div>`;
    const collection = (name: string, posts: string[]) =>
      `<div><table><tr><td>Name</td><td>${name}</td></tr>
      <tr><td>Type</td><td>a type</td></tr>
      <tr><td colspan="2"><h2>Media</h2><table>${posts
        .map((p) => `<tr><td colspan="2">${post(p)}</td></tr>`)
        .join("")}</table></td></tr></table></div>`;
    const page = (content: string) =>
      `<html><body><main>${content}</main></body></html>`;

    const { bookmarks } = parseImportFiles("instagram-saved", [
      page(post("reel/AbCdEfGhIj1") + post("p/ZyXwVuTsRq2")),
      page(
        collection("Food", ["reel/AbCdEfGhIj1", "p/OnlyInFood3"]) +
          collection("Space", ["reel/AbCdEfGhIj1"]),
      ),
    ]);

    expect(
      bookmarks.map((b) => [
        b.content?.type === "link" && b.content.url,
        b.paths,
      ]),
    ).toEqual([
      [
        "https://www.instagram.com/reel/AbCdEfGhIj1/",
        [
          ["Instagram Saved"],
          ["Instagram Collections", "Food"],
          ["Instagram Collections", "Space"],
        ],
      ],
      ["https://www.instagram.com/p/ZyXwVuTsRq2/", [["Instagram Saved"]]],
      [
        "https://www.instagram.com/p/OnlyInFood3/",
        [["Instagram Collections", "Food"]],
      ],
    ]);
  });
});

describe("parseTikTokFavoritesFile", () => {
  it("extracts favorited videos with dates", () => {
    const json = JSON.stringify({
      "Likes and Favorites": {
        "Favorite Videos": {
          FavoriteVideoList: [
            {
              Date: "2026-05-30 07:45:10",
              Link: "https://www.tiktokv.com/share/video/7000000000000000001/",
            },
            {
              Date: "2026-06-01 12:00:00",
              Link: "https://www.tiktokv.com/share/video/7000000000000000002/",
            },
          ],
        },
      },
    });

    const { bookmarks } = parseImportFile("tiktok-favorites", json);

    expect(bookmarks).toHaveLength(2);
    expect(bookmarks[0]).toMatchObject({
      title: "",
      content: {
        type: "link",
        url: "https://www.tiktokv.com/share/video/7000000000000000001/",
      },
      tags: [],
      paths: [["TikTok Favorites"]],
      addDate: Date.parse("2026-05-30T07:45:10Z") / 1000,
    });
  });

  it("also handles exports nested under an 'Activity' wrapper", () => {
    const json = JSON.stringify({
      Activity: {
        "Likes and Favorites": {
          "Favorite Videos": {
            FavoriteVideoList: [
              {
                Date: "2026-05-30 07:45:10",
                Link: "https://www.tiktokv.com/share/video/7000000000000000001/",
              },
            ],
          },
        },
      },
    });

    const { bookmarks } = parseImportFile("tiktok-favorites", json);
    expect(bookmarks).toHaveLength(1);
  });

  it("skips entries without an http(s) link", () => {
    const json = JSON.stringify({
      "Likes and Favorites": {
        "Favorite Videos": {
          FavoriteVideoList: [
            { Date: "2026-05-30 07:45:10", Link: "N/A" },
            { Date: "2026-05-30 07:45:10", Link: "javascript:alert(1)" },
            { Date: "2026-05-30 07:45:10" },
            {
              Date: "2026-05-30 07:45:10",
              Link: "https://www.tiktokv.com/share/video/7000000000000000001/",
            },
          ],
        },
      },
    });

    const { bookmarks } = parseImportFile("tiktok-favorites", json);
    expect(bookmarks).toHaveLength(1);
    expect(bookmarks[0].content).toEqual({
      type: "link",
      url: "https://www.tiktokv.com/share/video/7000000000000000001/",
    });
  });

  it("throws a descriptive error for invalid JSON", () => {
    expect(() => parseImportFile("tiktok-favorites", "not json")).toThrow(
      /not valid JSON/,
    );
  });

  it("throws a descriptive error when there are no favorited videos", () => {
    const json = JSON.stringify({ "Likes and Favorites": {} });
    expect(() => parseImportFile("tiktok-favorites", json)).toThrow(
      /No favorited TikTok videos/,
    );
  });
});

describe("parseTabSessionManagerStateFile", () => {
  it("converts lastAccessed from milliseconds to seconds", () => {
    const exported = [
      {
        date: 1700000000000,
        windows: {
          "1": {
            "0": {
              url: "https://example.com",
              title: "Example",
              lastAccessed: 1699999999000,
            },
          },
        },
      },
    ];

    const { bookmarks } = parseImportFile(
      "tab-session-manager",
      JSON.stringify(exported),
    );

    expect(bookmarks).toHaveLength(1);
    expect(bookmarks[0].addDate).toBe(1699999999);
  });
});
