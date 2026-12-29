import type { ZSidebarListOrder } from "@karakeep/shared/types/users";
import type { ZBookmarkListTreeNode } from "@karakeep/shared/utils/listUtils";

function groupKey({ item }: ZBookmarkListTreeNode) {
  return item.parentId ?? (item.userRole === "owner" ? "owned" : "shared");
}

export function sortListNodes(
  nodes: ZBookmarkListTreeNode[],
  order?: ZSidebarListOrder,
  stats?: Map<string, number>,
) {
  if (nodes.length < 2) return nodes;

  const ids =
    order?.mode === "custom" ? order.groups[groupKey(nodes[0])] : undefined;
  const positions = ids && new Map(ids.map((id, i) => [id, i]));

  return [...nodes].sort(({ item: a }, { item: b }) => {
    if (positions) {
      // New lists follow the saved ones, alphabetically.
      const diff =
        (positions.get(a.id) ?? ids.length) -
        (positions.get(b.id) ?? ids.length);
      if (diff) return diff;
    }
    if (order?.mode === "count") {
      const diff = (stats?.get(b.id) ?? 0) - (stats?.get(a.id) ?? 0);
      if (diff) return diff;
    }
    return order?.mode === "desc"
      ? b.name.localeCompare(a.name)
      : a.name.localeCompare(b.name);
  });
}

export function moveList(
  order: ZSidebarListOrder,
  siblings: ZBookmarkListTreeNode[],
  index: number,
  offset: -1 | 1,
): ZSidebarListOrder {
  const target = index + offset;
  if (!siblings[index] || !siblings[target]) return order;

  const ids = siblings.map(({ item }) => item.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return {
    mode: "custom",
    groups: { ...order.groups, [groupKey(siblings[index])]: ids },
  };
}
