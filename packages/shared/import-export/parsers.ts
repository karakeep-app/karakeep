// Copied from https://gist.github.com/devster31/4e8c6548fd16ffb75c02e6f24e27f9b9

import type { AnyNode } from "domhandler";
import * as cheerio from "cheerio";
import { parse } from "csv-parse/sync";
import { z } from "zod";

import { BookmarkTypes } from "../types/bookmarks";
import { zExportSchema } from "./exporters";

export type ImportSource =
  | "html"
  | "pocket"
  | "matter"
  | "omnivore"
  | "karakeep"
  | "linkwarden"
  | "tab-session-manager"
  | "mymind"
  | "readwise-reader"
  | "instapaper"
  | "onetab"
  | "instagram-saved"
  | "tiktok-favorites";

export interface ParsedBookmark {
  title: string;
  content?:
    | { type: BookmarkTypes.LINK; url: string }
    | { type: BookmarkTypes.TEXT; text: string };
  tags: string[];
  addDate?: number;
  notes?: string;
  archived?: boolean;
  paths: string[][];
  // Optional list IDs from the source file (used with top-level `lists`).
  listExternalIds?: string[];
}

export interface ParsedImportList {
  externalId: string;
  name: string;
  icon?: string;
  description?: string;
  parentExternalId: string | null;
  type: "manual" | "smart";
  query?: string;
}

export interface ParsedImportFile {
  bookmarks: ParsedBookmark[];
  lists: ParsedImportList[];
}

function parseNetscapeBookmarkFile(textContent: string): ParsedBookmark[] {
  if (!textContent.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>")) {
    throw Error("The uploaded html file does not seem to be a bookmark file");
  }

  const $ = cheerio.load(textContent);
  const bookmarks: ParsedBookmark[] = [];

  // Recursively traverse the bookmark hierarchy top-down
  function traverseFolder(
    element: cheerio.Cheerio<AnyNode>,
    currentPath: string[],
  ) {
    element.children().each((_index, child) => {
      const $child = $(child);

      // Check if this is a folder (DT with H3)
      const h3 = $child.children("h3").first();
      if (h3.length > 0) {
        const folderName = h3.text().trim() || "Unnamed";
        const newPath = [...currentPath, folderName];

        // Find the DL that follows this folder and recurse into it
        const dl = $child.children("dl").first();
        if (dl.length > 0) {
          traverseFolder(dl, newPath);
        }
      } else {
        // Check if this is a bookmark (DT with A)
        const anchor = $child.children("a").first();
        if (anchor.length > 0) {
          const addDate = anchor.attr("add_date");
          const tagsStr = anchor.attr("tags");
          const tags = tagsStr && tagsStr.length > 0 ? tagsStr.split(",") : [];
          const url = anchor.attr("href");

          bookmarks.push({
            title: anchor.text(),
            content: url
              ? { type: BookmarkTypes.LINK as const, url }
              : undefined,
            tags,
            addDate:
              typeof addDate === "undefined" ? undefined : parseInt(addDate),
            paths: [currentPath],
          });
        }
      }
    });
  }

  // Start traversal from the root DL element
  const rootDl = $("dl").first();
  if (rootDl.length > 0) {
    traverseFolder(rootDl, []);
  }

  return bookmarks;
}

function parsePocketBookmarkFile(textContent: string): ParsedBookmark[] {
  const records = parse(textContent, {
    columns: true,
    skip_empty_lines: true,
  }) as {
    title: string;
    url: string;
    time_added: string;
    tags: string;
    status?: string;
  }[];

  return records.map((record) => {
    return {
      title: record.title,
      content: { type: BookmarkTypes.LINK as const, url: record.url },
      tags: record.tags.length > 0 ? record.tags.split("|") : [],
      addDate: parseInt(record.time_added),
      archived: record.status === "archive",
      paths: [], // TODO
    };
  });
}

function parseMatterBookmarkFile(textContent: string): ParsedBookmark[] {
  const zMatterRecordSchema = z.object({
    Title: z.string(),
    Author: z.string(),
    Publisher: z.string(),
    URL: z.string(),
    Tags: z
      .string()
      .transform((tags) => (tags.length > 0 ? tags.split(";") : [])),
    "Word Count": z.string(),
    "In Queue": z.string().transform((inQueue) => inQueue === "False"),
    Favorited: z.string(),
    Read: z.string(),
    Highlight_Count: z.string(),
    "Last Interaction Date": z
      .string()
      .transform((date) => Date.parse(date) / 1000),
    "File Id": z.string(),
  });

  const zMatterExportSchema = z.array(zMatterRecordSchema);

  const records = parse(textContent, {
    columns: true,
    skip_empty_lines: true,
  });

  const parsed = zMatterExportSchema.safeParse(records);
  if (!parsed.success) {
    throw new Error(
      `The uploaded CSV file contains an invalid Matter bookmark file: ${parsed.error.toString()}`,
    );
  }

  return parsed.data.map((record) => {
    return {
      title: record.Title,
      content: { type: BookmarkTypes.LINK as const, url: record.URL },
      tags: record.Tags,
      addDate: record["Last Interaction Date"],
      archived: record["In Queue"],
      paths: [], // TODO
    };
  });
}

function parseKarakeepBookmarkFile(textContent: string): ParsedImportFile {
  const parsed = zExportSchema.safeParse(JSON.parse(textContent));
  if (!parsed.success) {
    throw new Error(
      `The uploaded JSON file contains an invalid bookmark file: ${parsed.error.toString()}`,
    );
  }

  const exportedLists = parsed.data.lists ?? [];
  const parsedLists: ParsedImportList[] = exportedLists.map((list) => ({
    externalId: list.id,
    name: list.name,
    icon: list.icon,
    description: list.description ?? undefined,
    parentExternalId: list.parentId,
    type: list.type,
    query: list.type === "smart" ? (list.query ?? undefined) : undefined,
  }));

  const manualListIds = new Set(
    exportedLists.filter((l) => l.type === "manual").map((l) => l.id),
  );

  const parsedBookmarks = parsed.data.bookmarks.map((bookmark) => {
    let content = undefined;
    if (bookmark.content?.type == BookmarkTypes.LINK) {
      content = {
        type: BookmarkTypes.LINK as const,
        url: bookmark.content.url,
      };
    } else if (bookmark.content?.type == BookmarkTypes.TEXT) {
      content = {
        type: BookmarkTypes.TEXT as const,
        text: bookmark.content.text,
      };
    }

    return {
      title: bookmark.title ?? "",
      content,
      tags: bookmark.tags,
      addDate: bookmark.createdAt,
      notes: bookmark.note ?? undefined,
      archived: bookmark.archived,
      paths: [],
      listExternalIds: (bookmark.lists ?? []).filter((listId) =>
        manualListIds.has(listId),
      ),
    };
  });

  return {
    bookmarks: parsedBookmarks,
    lists: parsedLists,
  };
}

function parseOmnivoreBookmarkFile(textContent: string): ParsedBookmark[] {
  const zOmnivoreExportSchema = z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      labels: z.array(z.string()),
      savedAt: z.coerce.date(),
      state: z.string().optional(),
    }),
  );

  const parsed = zOmnivoreExportSchema.safeParse(JSON.parse(textContent));
  if (!parsed.success) {
    throw new Error(
      `The uploaded JSON file contains an invalid omnivore bookmark file: ${parsed.error.toString()}`,
    );
  }

  return parsed.data.map((bookmark) => {
    return {
      title: bookmark.title ?? "",
      content: { type: BookmarkTypes.LINK as const, url: bookmark.url },
      tags: bookmark.labels,
      addDate: bookmark.savedAt.getTime() / 1000,
      archived: bookmark.state === "Archived",
      paths: [],
    };
  });
}

function parseLinkwardenBookmarkFile(textContent: string): ParsedBookmark[] {
  const zLinkwardenExportSchema = z.object({
    collections: z.array(
      z.object({
        id: z.number(),
        name: z.string(),
        parentId: z.number().nullable(),
        links: z.array(
          z.object({
            name: z.string(),
            url: z.string(),
            tags: z.array(z.object({ name: z.string() })),
            createdAt: z.coerce.date(),
          }),
        ),
      }),
    ),
  });

  const parsed = zLinkwardenExportSchema.safeParse(JSON.parse(textContent));
  if (!parsed.success) {
    throw new Error(
      `The uploaded JSON file contains an invalid Linkwarden bookmark file: ${parsed.error.toString()}`,
    );
  }

  // Build a map of collection id -> collection for path resolution
  const collectionsById = new Map(
    parsed.data.collections.map((c) => [c.id, c]),
  );

  // Resolve the full path for a collection by walking up the parent chain
  function getCollectionPath(collectionId: number): string[] {
    const path: string[] = [];
    let currentId: number | null = collectionId;
    while (currentId !== null) {
      const collection = collectionsById.get(currentId);
      if (!collection) break;
      path.unshift(collection.name);
      currentId = collection.parentId;
    }
    return path;
  }

  return parsed.data.collections.flatMap((collection) => {
    const collectionPath = getCollectionPath(collection.id);
    return collection.links.map((bookmark) => ({
      title: bookmark.name ?? "",
      content: { type: BookmarkTypes.LINK as const, url: bookmark.url },
      tags: bookmark.tags.map((tag) => tag.name),
      addDate: bookmark.createdAt.getTime() / 1000,
      paths: [collectionPath],
    }));
  });
}

function parseTabSessionManagerStateFile(
  textContent: string,
): ParsedBookmark[] {
  const zTab = z.object({
    url: z.string(),
    title: z.string(),
    lastAccessed: z.number(),
  });

  const zSession = z.object({
    windows: z.record(z.string(), z.record(z.string(), zTab)),
    date: z.number(),
  });

  const zTabSessionManagerSchema = z.array(zSession);

  const parsed = zTabSessionManagerSchema.safeParse(JSON.parse(textContent));
  if (!parsed.success) {
    throw new Error(
      `The uploaded JSON file contains an invalid Tab Session Manager bookmark file: ${parsed.error.toString()}`,
    );
  }

  // Get the object in data that has the most recent `date`
  const { windows } = parsed.data.reduce((prev, curr) =>
    prev.date > curr.date ? prev : curr,
  );

  return Object.values(windows).flatMap((window) =>
    Object.values(window).map((tab) => ({
      title: tab.title,
      content: { type: BookmarkTypes.LINK as const, url: tab.url },
      tags: [],
      // Tab Session Manager stores `lastAccessed` in milliseconds.
      addDate: tab.lastAccessed / 1000,
      paths: [], // Tab Session Manager doesn't have folders
    })),
  );
}

function parseMymindBookmarkFile(textContent: string): ParsedBookmark[] {
  const zMymindRecordSchema = z.object({
    id: z.string(),
    type: z.string(),
    title: z.string(),
    url: z.string(),
    content: z.string(),
    note: z.string(),
    tags: z.string(),
    created: z.string(),
  });

  const zMymindExportSchema = z.array(zMymindRecordSchema);

  const records = parse(textContent, {
    columns: true,
    skip_empty_lines: true,
  });

  const parsed = zMymindExportSchema.safeParse(records);
  if (!parsed.success) {
    throw new Error(
      `The uploaded CSV file contains an invalid mymind bookmark file: ${parsed.error.toString()}`,
    );
  }

  return parsed.data.map((record) => {
    // Determine content type based on presence of URL and content fields
    let content: ParsedBookmark["content"];
    if (record.url && record.url.trim().length > 0) {
      content = { type: BookmarkTypes.LINK as const, url: record.url.trim() };
    } else if (record.content && record.content.trim().length > 0) {
      content = {
        type: BookmarkTypes.TEXT as const,
        text: record.content.trim(),
      };
    }

    // Parse tags from comma-separated string
    const tags =
      record.tags && record.tags.trim().length > 0
        ? record.tags.split(",").map((tag) => tag.trim())
        : [];

    // Parse created date to timestamp (in seconds)
    const addDate = record.created
      ? new Date(record.created).getTime() / 1000
      : undefined;

    return {
      title: record.title || "",
      content,
      tags,
      addDate,
      notes:
        record.note && record.note.trim().length > 0 ? record.note : undefined,
      paths: [], // mymind doesn't have folder structure
    };
  });
}

function parseInstapaperBookmarkFile(textContent: string): ParsedBookmark[] {
  const zInstapaperRecordScheme = z.object({
    URL: z.string(),
    Title: z.string(),
    Selection: z.string(),
    Folder: z.string(),
    Timestamp: z.string(),
    Tags: z.string(),
  });

  const zInstapaperExportScheme = z.array(zInstapaperRecordScheme);

  const record = parse(textContent, {
    columns: true,
    skip_empty_lines: true,
  });

  const parsed = zInstapaperExportScheme.safeParse(record);

  if (!parsed.success) {
    throw new Error(
      `CSV file contains an invalid instapaper bookmark file: ${parsed.error.toString()}`,
    );
  }

  return parsed.data.map((record): ParsedBookmark => {
    let content: ParsedBookmark["content"];
    if (record.URL && record.URL.trim().length > 0) {
      content = { type: BookmarkTypes.LINK as const, url: record.URL.trim() };
    } else if (record.Selection && record.Selection.trim().length > 0) {
      content = {
        type: BookmarkTypes.TEXT as const,
        text: record.Selection.trim(),
      };
    }

    const addDate = parseInt(record.Timestamp);

    let tags: string[] = [];
    try {
      const parsedTags = JSON.parse(record.Tags);
      if (Array.isArray(parsedTags)) {
        tags = parsedTags.map((tag) => tag.toString().trim());
      }
    } catch {
      tags = [];
    }

    let archived = false;
    const paths = [];
    if (record.Folder === "Archive") {
      archived = true;
    } else if (record.Folder === "Unread") {
      // This maps to home feed in instapaper, do nothing.
    } else {
      // Instapaper "Starred" should map to favorites in karakeep, but
      // apparently instapaper export only includes on folder per bookmark
      // so for now, we'll treat the "Starred" as a normal folder.
      paths.push([record.Folder]);
    }

    return {
      title: record.Title || "",
      content,
      addDate,
      tags,
      paths,
      archived,
    };
  });
}

function parseReadwiseReaderBookmarkFile(
  textContent: string,
): ParsedBookmark[] {
  const zReadwiseReaderRecordScheme = z.object({
    Title: z.string(),
    URL: z.string(),
    ID: z.string(),
    "Document tags": z.string(),
    "Saved date": z.string(),
    "Reading progress": z.string(),
    Location: z.string(),
    Seen: z.enum(["True", "False"]),
  });

  const zReadwiseReaderExportScheme = z.array(zReadwiseReaderRecordScheme);

  const record = parse(textContent, {
    columns: true,
    skip_empty_lines: true,
    cast: function (value, context) {
      //Replace for json parsing; original comes with \' instead of \" so it's not json parsable.
      if (context.column === "Document tags") {
        return value
          .replace(/\\'/g, "'")
          .replace(/(^|\[|,)\s*'/g, '$1"')
          .replace(/'\s*(]|,|$)/g, '"$1')
          .replace(/""/g, '"');
      }
      return value;
    },
  });

  const parsed = zReadwiseReaderExportScheme.safeParse(record);

  if (!parsed.success) {
    throw new Error(
      `CSV file contains an invalid Readwise Reader bookmark file: ${parsed.error.toString()}`,
    );
  }

  //Feed (RSS) articles are included automatically, so filter them. Only include actively added links.
  const feedFilteredArticles = parsed.data.filter(
    (record) => record.Location !== "feed",
  );
  const emptyFilteredArticles = feedFilteredArticles.filter(
    (record) => record.URL && record.URL.trim().length > 0,
  );

  return emptyFilteredArticles.map((record) => {
    let content: ParsedBookmark["content"] = {
      type: BookmarkTypes.LINK as const,
      url: record.URL.trim(),
    };

    const addDate = new Date(record["Saved date"]).getTime() / 1000;

    let tags: string[] = [];
    try {
      const documentTags = record["Document tags"];
      if (documentTags) {
        const parsedTags = JSON.parse(documentTags);
        if (Array.isArray(parsedTags)) {
          tags = parsedTags.map((tag) => tag.toString().trim());
        }
      }
    } catch {
      tags = [];
    }

    return {
      title: record.Title || "",
      content,
      addDate,
      tags,
      paths: [], // TODO
      archived: record.Location === "archive",
    };
  });
}

function parseOneTabFile(textContent: string): ParsedBookmark[] {
  const bookmarks: ParsedBookmark[] = [];

  for (const line of textContent.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // OneTab format: "URL | Title" or just "URL"
    const pipeIndex = trimmed.indexOf(" | ");
    let url: string;
    let title: string;

    if (pipeIndex !== -1) {
      url = trimmed.substring(0, pipeIndex).trim();
      title = trimmed.substring(pipeIndex + 3).trim();
    } else {
      url = trimmed;
      title = "";
    }

    // Skip lines that don't look like URLs (group headers, timestamps, etc.)
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      continue;
    }

    bookmarks.push({
      title,
      content: { type: BookmarkTypes.LINK as const, url },
      tags: [],
      paths: [],
    });
  }

  return bookmarks;
}

const INSTAGRAM_POST_LINK_SELECTOR =
  "a[href*='instagram.com/reel/'], a[href*='instagram.com/p/']";
const INSTAGRAM_POST_LINK_REGEX =
  /^https:\/\/(?:www\.)?instagram\.com\/(reel|p)\/([A-Za-z0-9_-]+)\/?/;

function normalizeInstagramPostUrl(href: string) {
  const match = href.match(INSTAGRAM_POST_LINK_REGEX);
  if (!match) {
    return null;
  }
  return {
    isReel: match[1] === "reel",
    url: `https://www.instagram.com/${match[1]}/${match[2]}/`,
  };
}

// Instagram's "saved collections" export (your_instagram_activity/saved/saved_collections.html)
// groups a subset of saved posts into user-created folders. Its collection
// names live in the first row of each collection's own table, which (unlike
// every label in the file) isn't localized text we can match on, so we read
// it positionally instead: for each direct child of <main> (one per
// collection), the first table's first row's second cell is the name, and
// every reel/post link nested anywhere below that same child belongs to it.
function parseInstagramSavedCollectionsFile(
  textContent: string,
): Map<string, Set<string>> {
  const $ = cheerio.load(textContent);
  const urlToCollectionNames = new Map<string, Set<string>>();

  $("main")
    .children()
    .each((_index, collectionEl) => {
      const $collection = $(collectionEl);
      const name = $collection
        .find("table")
        .first()
        .find("tr")
        .first()
        .find("td")
        .eq(1)
        .text()
        .trim();
      if (!name) {
        return;
      }

      $collection.find(INSTAGRAM_POST_LINK_SELECTOR).each((_i, a) => {
        const href = $(a).attr("href");
        const normalized = href ? normalizeInstagramPostUrl(href) : null;
        if (!normalized) {
          return;
        }
        let names = urlToCollectionNames.get(normalized.url);
        if (!names) {
          names = new Set();
          urlToCollectionNames.set(normalized.url, names);
        }
        names.add(name);
      });
    });

  return urlToCollectionNames;
}

// Instagram's "saved posts" export (your_instagram_activity/saved/saved_posts.html
// inside the "Download your information" zip) is a legacy Facebook-style HTML
// table, not a Netscape bookmark file. Crucially, all of its labels (e.g. the
// German "Untertitel" for "Caption") are localized to the account's language,
// so we deliberately avoid matching on any label text. The only locale-stable
// signal is the anchor href itself, which always points at
// instagram.com/reel/<id>/ or instagram.com/p/<id>/. Title/description are
// intentionally left blank; Karakeep's own crawler fills those in from the
// live page after import.
//
// `urlToCollectionNames`, when provided from saved_collections.html, adds
// each matching post to its collection's list *in addition to* the main
// "Instagram Saved" list, since Instagram lets a post belong to several
// collections at once.
function parseInstagramSavedPostsFile(
  textContent: string,
  urlToCollectionNames?: Map<string, Set<string>>,
): ParsedBookmark[] {
  const $ = cheerio.load(textContent);
  const bookmarks: ParsedBookmark[] = [];
  const seenUrls = new Set<string>();

  $(INSTAGRAM_POST_LINK_SELECTOR).each((_index, el) => {
    const href = $(el).attr("href");
    const normalized = href ? normalizeInstagramPostUrl(href) : null;
    if (!normalized) {
      return;
    }
    const { isReel, url } = normalized;
    if (seenUrls.has(url)) {
      return;
    }
    seenUrls.add(url);

    const paths: string[][] = [["Instagram Saved"]];
    for (const collectionName of urlToCollectionNames?.get(url) ?? []) {
      paths.push(["Instagram Collections", collectionName]);
    }

    bookmarks.push({
      title: "",
      content: { type: BookmarkTypes.LINK as const, url },
      tags: [isReel ? "instagram-reel" : "instagram-post"],
      paths,
    });
  });

  if (bookmarks.length === 0) {
    throw new Error(
      "No saved Instagram posts or reels were found in the uploaded file. Make sure you're uploading the saved_posts.html file from your_instagram_activity/saved/ in your Instagram data export.",
    );
  }

  return bookmarks;
}

const zTikTokFavoriteVideoSchema = z.object({
  Date: z.string().optional(),
  Link: z.string().refine(
    (u) => {
      try {
        return ["http:", "https:"].includes(new URL(u).protocol);
      } catch {
        return false;
      }
    },
    { message: "Link must be an http(s) URL" },
  ),
});

// TikTok's "Favorite Videos" export (user_data_tiktok.json, under
// "Likes and Favorites" > "Favorite Videos" > "FavoriteVideoList") is the
// user's bookmarked/saved videos, distinct from the much larger "Like List".
// We only import favorites here, matching the "saved" semantics of a
// bookmark manager. TikTok has nested this under an "Activity" wrapper in
// some export versions, so both shapes are checked.
function parseTikTokFavoritesFile(textContent: string): ParsedBookmark[] {
  let data: unknown;
  try {
    data = JSON.parse(textContent);
  } catch {
    throw new Error(
      "The uploaded file is not valid JSON. Make sure you're uploading the user_data_tiktok.json file from your TikTok data export.",
    );
  }

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(
      "No favorited TikTok videos were found. Make sure you're uploading the user_data_tiktok.json file from a TikTok data export that includes 'Favorite Videos'.",
    );
  }
  const root = data as Record<string, unknown>;
  const likesAndFavorites =
    (root["Likes and Favorites"] as Record<string, unknown> | undefined) ??
    ((root["Activity"] as Record<string, unknown> | undefined)?.[
      "Likes and Favorites"
    ] as Record<string, unknown> | undefined);
  const favoriteVideos = (
    likesAndFavorites?.["Favorite Videos"] as
      | Record<string, unknown>
      | undefined
  )?.["FavoriteVideoList"];

  const parsed = z.array(zTikTokFavoriteVideoSchema).safeParse(favoriteVideos);
  if (!parsed.success || parsed.data.length === 0) {
    throw new Error(
      "No favorited TikTok videos were found. Make sure you're uploading the user_data_tiktok.json file from a TikTok data export that includes 'Favorite Videos'.",
    );
  }

  return parsed.data.map((fav) => {
    let addDate: number | undefined;
    if (fav.Date) {
      // TikTok exports dates as "YYYY-MM-DD HH:mm:ss" in UTC.
      const parsedMs = Date.parse(`${fav.Date.replace(" ", "T")}Z`);
      if (!Number.isNaN(parsedMs)) {
        addDate = parsedMs / 1000;
      }
    }

    return {
      title: "",
      content: { type: BookmarkTypes.LINK as const, url: fav.Link },
      tags: ["tiktok-favorite"],
      addDate,
      paths: [["TikTok Favorites"]],
    };
  });
}

function deduplicateBookmarks(bookmarks: ParsedBookmark[]): ParsedBookmark[] {
  const deduplicatedBookmarksMap = new Map<string, ParsedBookmark>();
  const textBookmarks: ParsedBookmark[] = [];

  for (const bookmark of bookmarks) {
    if (bookmark.content?.type === BookmarkTypes.LINK) {
      const url = bookmark.content.url;
      if (deduplicatedBookmarksMap.has(url)) {
        const existing = deduplicatedBookmarksMap.get(url)!;
        // Merge tags
        existing.tags = [...new Set([...existing.tags, ...bookmark.tags])];
        // Merge paths
        existing.paths = [...existing.paths, ...bookmark.paths];
        if (existing.listExternalIds || bookmark.listExternalIds) {
          existing.listExternalIds = [
            ...new Set([
              ...(existing.listExternalIds ?? []),
              ...(bookmark.listExternalIds ?? []),
            ]),
          ];
        }
        const existingDate = existing.addDate ?? Infinity;
        const newDate = bookmark.addDate ?? Infinity;
        if (newDate < existingDate) {
          existing.addDate = bookmark.addDate;
        }
        // Append notes if both exist
        if (existing.notes && bookmark.notes) {
          existing.notes = `${existing.notes}\n---\n${bookmark.notes}`;
        } else if (bookmark.notes) {
          existing.notes = bookmark.notes;
        }
        // For archived status, prefer archived if either is archived
        if (bookmark.archived === true) {
          existing.archived = true;
        }
        // Title: keep existing one for simplicity
      } else {
        deduplicatedBookmarksMap.set(url, bookmark);
      }
    } else {
      // Keep text bookmarks as they are (no URL to dedupe on)
      textBookmarks.push(bookmark);
    }
  }

  return [...deduplicatedBookmarksMap.values(), ...textBookmarks];
}

export function parseImportFile(
  source: ImportSource,
  textContent: string,
): ParsedImportFile {
  if (source === "karakeep") {
    const parsed = parseKarakeepBookmarkFile(textContent);
    return {
      bookmarks: deduplicateBookmarks(parsed.bookmarks),
      lists: parsed.lists,
    };
  }

  let result: ParsedBookmark[];
  switch (source) {
    case "html":
      result = parseNetscapeBookmarkFile(textContent);
      break;
    case "pocket":
      result = parsePocketBookmarkFile(textContent);
      break;
    case "matter":
      result = parseMatterBookmarkFile(textContent);
      break;
    case "omnivore":
      result = parseOmnivoreBookmarkFile(textContent);
      break;
    case "linkwarden":
      result = parseLinkwardenBookmarkFile(textContent);
      break;
    case "tab-session-manager":
      result = parseTabSessionManagerStateFile(textContent);
      break;
    case "mymind":
      result = parseMymindBookmarkFile(textContent);
      break;
    case "instapaper":
      result = parseInstapaperBookmarkFile(textContent);
      break;
    case "readwise-reader":
      result = parseReadwiseReaderBookmarkFile(textContent);
      break;
    case "onetab":
      result = parseOneTabFile(textContent);
      break;
    case "instagram-saved": {
      // The web UI lets users optionally attach saved_collections.html
      // alongside saved_posts.html, bundling both as
      // { postsHtml, collectionsHtml } JSON. Anything that isn't that shape
      // (e.g. a bare saved_posts.html passed directly) is treated as the
      // posts file on its own, with no collection membership.
      let postsHtml = textContent;
      let collectionsHtml: string | undefined;
      try {
        const combined: unknown = JSON.parse(textContent);
        if (
          combined &&
          typeof combined === "object" &&
          typeof (combined as Record<string, unknown>).postsHtml === "string"
        ) {
          postsHtml = (combined as Record<string, unknown>).postsHtml as string;
          const maybeCollectionsHtml = (combined as Record<string, unknown>)
            .collectionsHtml;
          if (typeof maybeCollectionsHtml === "string") {
            collectionsHtml = maybeCollectionsHtml;
          }
        }
      } catch {
        // Not JSON - textContent is the raw saved_posts.html itself.
      }
      const urlToCollectionNames = collectionsHtml
        ? parseInstagramSavedCollectionsFile(collectionsHtml)
        : undefined;
      result = parseInstagramSavedPostsFile(postsHtml, urlToCollectionNames);
      break;
    }
    case "tiktok-favorites":
      result = parseTikTokFavoritesFile(textContent);
      break;
  }
  return { bookmarks: deduplicateBookmarks(result), lists: [] };
}
