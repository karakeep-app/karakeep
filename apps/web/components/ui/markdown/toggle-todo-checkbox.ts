/**
 * Toggles the task checkbox of the list item that starts at `listItemOffset`
 * in the markdown source.
 *
 * `listItemOffset` is the `position.start.offset` remark-gfm reports for the
 * clicked task's `listItem`, so the target is the item that was rendered
 * instead of a line this helper re-parses on its own. GFM also accepts the
 * checkbox on the line after the list marker, so the marker is the first
 * `[ ]` or `[x]` at or after that offset.
 */
export function toggleTodoCheckbox(
  markdown: string,
  listItemOffset: number,
): string {
  const marker = /\[([ xX])\]/.exec(markdown.slice(listItemOffset));
  if (!marker) {
    return markdown;
  }
  const stateAt = listItemOffset + marker.index + 1;
  const next = markdown[stateAt] === " " ? "x" : " ";
  return `${markdown.slice(0, stateAt)}${next}${markdown.slice(stateAt + 1)}`;
}
