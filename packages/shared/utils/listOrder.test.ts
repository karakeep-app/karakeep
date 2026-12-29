import { describe, expect, it } from "vitest";

import type { ZSidebarListOrder } from "../types/users";
import type { ZBookmarkListTreeNode } from "./listUtils";

import { mergeListOrder, moveList, sortListNodes } from "./listOrder";

function node(
  id: string,
  parentId: string | null = null,
): ZBookmarkListTreeNode {
  return {
    item: {
      id,
      name: id,
      parentId,
      userRole: "owner",
      type: "manual",
      icon: "",
      public: false,
      hasCollaborators: false,
    },
    children: [],
  };
}

describe("sidebar list order", () => {
  const a = node("A");
  const b = node("B");
  const c = node("C");
  const order: ZSidebarListOrder = { mode: "custom", groups: {} };

  it("ignores a draft on older servers but accepts it for a new account", () => {
    const draft = moveList(order, [a, b], 1, -1);
    expect(mergeListOrder(undefined, draft)).toBeUndefined();
    expect(mergeListOrder(null, draft)).toEqual(draft);
  });

  it("keeps other devices' edits when reordering one group or changing modes", () => {
    const saved = { ...order, groups: { owned: ["B", "A"], A: ["C", "D"] } };
    const nested = mergeListOrder(saved, {
      mode: "custom",
      groups: { A: ["D", "C"] },
    });
    expect(mergeListOrder(nested, { mode: "desc", groups: {} })).toEqual({
      mode: "desc",
      groups: { owned: ["B", "A"], A: ["D", "C"] },
    });
  });

  it("sorts by name without changing the original tree", () => {
    const nodes = [b, c, a];
    expect(sortListNodes(nodes)).toEqual([a, b, c]);
    expect(sortListNodes(nodes, { ...order, mode: "desc" })).toEqual([c, b, a]);
    expect(nodes).toEqual([b, c, a]);
  });

  it("sorts by bookmark count with an alphabetical fallback", () => {
    const stats = new Map([
      ["C", 5],
      ["A", 0],
    ]);
    const byCount = { ...order, mode: "count" } as const;
    expect(sortListNodes([b, c, a], byCount, stats)).toEqual([c, a, b]);
    expect(sortListNodes([b, c, a], byCount)).toEqual([a, b, c]);
  });

  it("keeps moves local to the parent and ownership group", () => {
    const children = [node("D", "A"), node("E", "A")];
    const shared = [node("F"), node("G")];
    for (const list of shared) list.item.userRole = "viewer";

    const rootsMoved = moveList(order, [a, b], 1, -1);
    const nestedMoved = moveList(rootsMoved, children, 0, 1);
    const result = moveList(nestedMoved, shared, 1, -1);
    expect(sortListNodes([a, b], result)).toEqual([b, a]);
    expect(sortListNodes(children, result)).toEqual([children[1], children[0]]);
    expect(sortListNodes(shared, result)).toEqual([shared[1], shared[0]]);
    expect(moveList(result, shared, 0, -1)).toBe(result);
  });

  it("keeps renamed lists in place, ignores deletions and appends new lists", () => {
    const moved = moveList(order, [a, b, c], 2, -1);
    const renamed = node("A");
    renamed.item.name = "Z";
    expect(sortListNodes([c, node("D"), renamed, node("B2")], moved)).toEqual([
      renamed,
      c,
      node("B2"),
      node("D"),
    ]);
  });
});
