import type { ZSortOrder } from "@karakeep/shared/types/bookmarks";
import type { ZCursor } from "@karakeep/shared/types/pagination";

import type { Context } from "..";
import { Bookmark } from "../models/bookmarks";
import { List } from "../models/lists";
import { buildImpersonatingAuthedContext } from "./impersonate";

export async function getPublicListContents(
  ctx: Context,
  listId: string,
  token: string | null,
  pagination: {
    limit: number;
    order: Exclude<ZSortOrder, "relevance">;
    cursor: ZCursor | null | undefined;
  },
) {
  const listdb = await List.getPublicList(ctx, listId, token);

  // The token here acts as an authed context, so we can create
  // an impersonating context for the list owner as long as
  // we don't leak the context.
  const authedCtx = await buildImpersonatingAuthedContext(
    listdb.userId,
    ctx.db,
  );
  const listObj = List.fromData(
    authedCtx,
    {
      ...listdb,
      userRole: "public",
      hasCollaborators: false, // Public lists don't expose collaborators
    },
    null,
  );
  const numItems = await listObj.getSize();
  const list = listObj.asZBookmarkList();

  // Filtering by listId instead of by ids, because the ids path is scoped to
  // the list owner and would hide the bookmarks added by collaborators.
  const bookmarks = await Bookmark.loadMulti(authedCtx, {
    listId: listObj.id,
    includeContent: false,
    limit: pagination.limit,
    sortOrder: pagination.order,
    cursor: pagination.cursor,
  });

  return {
    list: {
      icon: list.icon,
      name: list.name,
      description: list.description,
      ownerName: listdb.user.name,
      numItems,
    },
    bookmarks: bookmarks.bookmarks.map((b) => b.asPublicBookmark()),
    nextCursor: bookmarks.nextCursor,
  };
}
