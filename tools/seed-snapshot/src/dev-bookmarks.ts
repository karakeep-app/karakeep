import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { db, schema } from "@karakeep/db";
import { LocalFileSystemAssetStore } from "@karakeep/plugins/assetstore-filesystem/implementation";
import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

const lists = {
  "Places to Go": "🗺️",
  "Design Inspiration": "🎨",
  Recipes: "🍜",
};

// Newest first. Bundle the artwork so a fresh worktree needs no crawler.
const links: {
  banner: string;
  title: string;
  description: string;
  url: string;
  tags: string[];
  list: keyof typeof lists;
  favourited?: boolean;
}[] = [
  {
    banner: "fuji",
    title: "Mount Fuji in Cherry Blossom Season",
    description:
      "Climb the steps to Chureito Pagoda for a view of Mount Fuji framed by cherry blossoms.",
    url: "https://www.japan-guide.com/e/e6917.html",
    tags: ["Japan", "Travel", "Photography"],
    list: "Places to Go",
    favourited: true,
  },
  {
    banner: "keyboard",
    title: "Build Your First Mechanical Keyboard",
    description:
      "A step-by-step guide to choosing parts, fitting switches, and testing a custom keyboard.",
    url: "https://www.tomshardware.com/how-to/build-custom-mechanical-keyboard",
    tags: ["Keyboards", "DIY", "Hardware"],
    list: "Design Inspiration",
  },
  {
    banner: "cabin",
    title: "Modern Cabins in the Woods",
    description:
      "A collection of small retreats with timber walls, wide windows, and views into the forest.",
    url: "https://www.dezeen.com/tag/cabins/",
    tags: ["Architecture", "Interiors", "Nature"],
    list: "Design Inspiration",
  },
  {
    banner: "waves",
    title: "The Art of Risograph Printing",
    description:
      "A community guide to Risograph printers, ink colors, and studios around the world.",
    url: "https://stencil.wiki/wiki/Main_Page",
    tags: ["Printmaking", "Graphic Design", "Color"],
    list: "Design Inspiration",
  },
  {
    banner: "ramen",
    title: "Homemade Miso Ramen",
    description:
      "Make a rich miso broth and top each bowl with chashu, scallions, and a soft-boiled egg.",
    url: "https://www.justonecookbook.com/homemade-chashu-miso-ramen/",
    tags: ["Japanese", "Noodles", "Dinner"],
    list: "Recipes",
    favourited: true,
  },
  {
    banner: "nebula",
    title: "The Pillars of Creation",
    description:
      "Explore the young stars and intricate clouds of dust in this view from the James Webb Space Telescope.",
    url: "https://science.nasa.gov/asset/webb/pillars-of-creation-nircam-image/",
    tags: ["Space", "Astronomy", "Photography"],
    list: "Design Inspiration",
  },
  {
    banner: "dolomites",
    title: "Hiking in the Dolomites",
    description:
      "Compare routes through the Italian Alps, from short lakeside walks to rocky mountain passes.",
    url: "https://www.earthtrekkers.com/best-hikes-in-the-dolomites/",
    tags: ["Italy", "Hiking", "Travel"],
    list: "Places to Go",
  },
  {
    banner: "glass",
    title: "Glass Materials in Blender",
    description:
      "Use the Glass BSDF shader to control how light reflects and bends through glass.",
    url: "https://docs.blender.org/manual/en/latest/render/shader_nodes/shader/glass.html",
    tags: ["3D", "Blender", "Materials"],
    list: "Design Inspiration",
  },
  {
    banner: "surf",
    title: "A Guide to Surfing in Portugal",
    description:
      "Explore surf breaks along the Portuguese coast and find a beach that suits your experience.",
    url: "https://www.surfertoday.com/surfing/the-best-surf-spots-in-portugal",
    tags: ["Portugal", "Surfing", "Travel"],
    list: "Places to Go",
  },
];

const user = await db.query.users.findFirst({
  where: (users, { eq }) => eq(users.email, "test1@example.com"),
  with: {
    tags: true,
    bookmarks: {
      columns: {},
      with: { link: { columns: { url: true } } },
    },
  },
});
if (!user) {
  throw new Error("Expected the dev snapshot to contain test1@example.com");
}

// Setup may have stopped after the transaction committed but before removing the marker.
const savedUrls = new Set(user.bookmarks.map(({ link }) => link?.url));
if (links.every(({ url }) => savedUrls.has(url))) {
  process.exit(0);
}

const userId = user.id;
const store = new LocalFileSystemAssetStore(serverConfig.assetsDir);
const contentType = "image/webp";
const bookmarks = await Promise.all(
  links.map(async (link) => {
    const assetId = randomUUID();
    const asset = await readFile(
      new URL(`../banners/${link.banner}.webp`, import.meta.url),
    );
    await store.saveAsset({
      userId,
      assetId,
      asset,
      metadata: { contentType },
    });
    return { link, banner: { id: assetId, size: asset.length, contentType } };
  }),
);

db.transaction((tx) => {
  const tags = new Map(user.tags.map((tag) => [tag.name, tag.id]));
  const listIds = new Map<string, string>();
  const now = Date.now();
  for (const [index, { link, banner }] of bookmarks.entries()) {
    const createdAt = new Date(now - index * 12 * 60 * 60 * 1000);
    const { id: bookmarkId } = tx
      .insert(schema.bookmarks)
      .values({
        userId,
        type: BookmarkTypes.LINK,
        source: "web",
        createdAt,
        dbCreatedAt: createdAt,
        favourited: link.favourited,
        taggingStatus: "success",
        summarizationStatus: null,
        embeddingStatus: null,
      })
      .returning()
      .get();
    tx.insert(schema.bookmarkLinks)
      .values({
        id: bookmarkId,
        url: link.url,
        title: link.title,
        description: link.description,
        readerViewStatus: "unavailable",
        crawlStatus: "success",
        crawledAt: createdAt,
      })
      .run();
    tx.insert(schema.assets)
      .values({
        ...banner,
        userId,
        bookmarkId,
        assetType: schema.AssetTypes.LINK_BANNER_IMAGE,
      })
      .run();

    let listId = listIds.get(link.list);
    if (!listId) {
      listId = tx
        .insert(schema.bookmarkLists)
        .values({
          userId,
          name: link.list,
          icon: lists[link.list],
          type: "manual",
        })
        .returning()
        .get().id;
      listIds.set(link.list, listId);
    }
    tx.insert(schema.bookmarksInLists).values({ bookmarkId, listId }).run();

    for (const name of link.tags) {
      let tagId = tags.get(name);
      if (!tagId) {
        tagId = tx
          .insert(schema.bookmarkTags)
          .values({ userId, name })
          .returning()
          .get().id;
        tags.set(name, tagId);
      }
      tx.insert(schema.tagsOnBookmarks)
        .values({ bookmarkId, tagId, attachedBy: "human" })
        .run();
    }
  }
});
