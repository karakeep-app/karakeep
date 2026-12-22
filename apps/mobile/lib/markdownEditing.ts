// Pure text transforms behind the markdown editor's formatting toolbar.

import { isWordChar, parseMarkdown } from "./markdownParser";

export interface Selection {
  start: number;
  end: number;
}

export interface EditResult {
  text: string;
  selection: Selection;
}

export type LineFormat = "heading" | "bullet" | "numbered" | "task" | "quote";

// Quotes wrap the other formats, so they're matched on their own and count as
// indentation for the rest.
const QUOTE_PREFIX_RE = /^([ \t]*)(>[ \t]?)?/;
const LINE_PREFIX_RE =
  /^([ \t]*(?:>[ \t]?)*[ \t]*)(#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

const LINE_FORMAT_RE: Record<LineFormat, RegExp> = {
  heading: /^#{1,6}[ \t]+$/,
  bullet: /^[-*+][ \t]+$/,
  numbered: /^\d{1,9}[.)][ \t]+$/,
  task: /^[-*+][ \t]+\[[ xX]\][ \t]+$/,
  quote: /^>[ \t]?$/,
};

function linePrefix(format: LineFormat, index: number) {
  switch (format) {
    case "heading":
      return "## ";
    case "bullet":
      return "- ";
    case "numbered":
      return `${index + 1}. `;
    case "task":
      return "- [ ] ";
    case "quote":
      return "> ";
  }
}

/**
 * Wraps the selection in `marker` (e.g. `**`), or unwraps it if it is already
 * wrapped. With an empty selection the markers are inserted around the cursor.
 */
export function toggleInline(
  text: string,
  selection: Selection,
  marker: string,
): EditResult {
  const { start, end } = selection;
  const m = marker.length;
  const selected = text.slice(start, end);

  if (
    text.slice(start - m, start) === marker &&
    text.slice(end, end + m) === marker
  ) {
    return {
      text: text.slice(0, start - m) + selected + text.slice(end + m),
      selection: { start: start - m, end: end - m },
    };
  }
  if (
    selected.length >= 2 * m &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    const inner = selected.slice(m, selected.length - m);
    return {
      text: text.slice(0, start) + inner + text.slice(end),
      selection: { start, end: start + inner.length },
    };
  }
  return {
    text: text.slice(0, start) + marker + selected + marker + text.slice(end),
    selection: { start: start + m, end: end + m },
  };
}

/**
 * Counts the emphasis markers that wrap the selection, first the ones around it
 * and then the ones at its edges. One is italic, two bold and three both.
 */
function countWrapping(
  text: string,
  { start, end }: Selection,
  marker: "*" | "_",
) {
  const countFrom = (pos: number, step: 1 | -1) => {
    let count = 0;
    while (text[pos + count * step] === marker) {
      count++;
    }
    return count;
  };
  // Underscores next to a word character are literal, as in snake_case.
  const isLiteral = (before: number, after: number) =>
    marker === "_" && (isWordChar(text[before]) || isWordChar(text[after]));

  const before = countFrom(start - 1, -1);
  const after = countFrom(end, 1);
  return [
    isLiteral(start - 1 - before, end + after) ? 0 : Math.min(before, after),
    isLiteral(start - 1, end)
      ? 0
      : Math.min(countFrom(start, 1), countFrom(end - 1, -1)),
  ];
}

/** Toggles bold. New bold uses `**`, but `__` is removed too. */
export function toggleBold(text: string, selection: Selection): EditResult {
  const hasUnderscores = countWrapping(text, selection, "_").some(
    (count) => count >= 2,
  );
  return toggleInline(text, selection, hasUnderscores ? "__" : "**");
}

/**
 * Toggles italic. New italics use `_`, except inside a word, where it has no
 * effect, or next to another `_`, where it would read as bold.
 */
export function toggleItalic(text: string, selection: Selection): EditResult {
  const { start, end } = selection;
  for (const marker of ["*", "_"] as const) {
    if (countWrapping(text, selection, marker).some((n) => n % 2 === 1)) {
      return toggleInline(text, selection, marker);
    }
  }
  const useStar =
    isWordChar(text[start - 1]) ||
    isWordChar(text[end]) ||
    [start - 1, start, end - 1, end].some((pos) => text[pos] === "_");
  return toggleInline(text, selection, useStar ? "*" : "_");
}

/**
 * Applies a block format to every line touched by the selection. If all of
 * those lines already have it, it's removed instead. Headings and lists replace
 * each other, while quotes are added around them.
 */
export function toggleLineFormat(
  text: string,
  selection: Selection,
  format: LineFormat,
): EditResult {
  // lastIndexOf treats a negative position as 0.
  const blockStart =
    selection.start === 0 ? 0 : text.lastIndexOf("\n", selection.start - 1) + 1;
  // A selection that ends right after a newline doesn't touch the next line.
  let blockEnd = text.indexOf(
    "\n",
    selection.end > selection.start ? selection.end - 1 : selection.end,
  );
  if (blockEnd === -1) {
    blockEnd = text.length;
  }

  const lines = text.slice(blockStart, blockEnd).split("\n");
  const prefixRe = format === "quote" ? QUOTE_PREFIX_RE : LINE_PREFIX_RE;
  const parsed = lines.map((line) => {
    const match = prefixRe.exec(line)!;
    return {
      indent: match[1]!,
      prefix: match[2] ?? "",
      body: line.slice(match[0].length),
    };
  });
  const removing = parsed.every(({ prefix }) =>
    LINE_FORMAT_RE[format].test(prefix),
  );

  const newPrefixes = parsed.map((_, index) =>
    removing ? "" : linePrefix(format, index),
  );

  // Maps a position in the old text to the new one. Positions that sat inside
  // a replaced prefix move to the start of that line's text.
  const mapPosition = (pos: number) => {
    let delta = 0;
    let lineOffset = blockStart;
    for (let i = 0; i < parsed.length; i++) {
      const { indent, prefix } = parsed[i]!;
      const prefixStart = lineOffset + indent.length;
      if (pos >= prefixStart + prefix.length) {
        delta += newPrefixes[i]!.length - prefix.length;
      } else if (pos > prefixStart) {
        return prefixStart + delta + newPrefixes[i]!.length;
      } else {
        break;
      }
      lineOffset += lines[i]!.length + 1;
    }
    return pos + delta;
  };

  const newLines = parsed.map(
    ({ indent, body }, index) => indent + newPrefixes[index] + body,
  );
  return {
    text:
      text.slice(0, blockStart) + newLines.join("\n") + text.slice(blockEnd),
    selection: {
      start: mapPosition(selection.start),
      end: mapPosition(selection.end),
    },
  };
}

/**
 * Turns the selection into a link label and leaves the cursor where the URL
 * goes. With no selection the cursor is placed inside the label brackets.
 */
export function insertLink(text: string, selection: Selection): EditResult {
  const { start, end } = selection;
  const label = text.slice(start, end);
  const cursor = label ? start + label.length + 3 : start + 1;
  return {
    text: `${text.slice(0, start)}[${label}]()${text.slice(end)}`,
    selection: { start: cursor, end: cursor },
  };
}

/**
 * Continues a list when Enter is pressed at the end of a list item, and ends
 * the list when Enter is pressed on an empty item. Returns null when the edit
 * wasn't a newline typed after a list item, or was in a code block.
 */
export function continueList(
  prevText: string,
  nextText: string,
  prevSelection: Selection,
): EditResult | null {
  // Only a single newline typed at a collapsed cursor counts. The cursor is
  // what disambiguates a newline typed next to an existing one.
  const at = prevSelection.start;
  if (
    prevSelection.end !== at ||
    nextText.length !== prevText.length + 1 ||
    nextText[at] !== "\n" ||
    nextText.slice(0, at) !== prevText.slice(0, at) ||
    nextText.slice(at + 1) !== prevText.slice(at)
  ) {
    return null;
  }

  const lineStart = prevText.lastIndexOf("\n", at - 1) + 1;
  const line = prevText.slice(lineStart, at);
  const match =
    /^([ \t]*(?:>[ \t]?)*[ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/.exec(
      line,
    );
  if (!match) {
    return null;
  }
  const inCodeBlock = parseMarkdown(prevText).some(
    ({ type, start, length }) =>
      type === "pre" && start <= at && at <= start + length,
  );
  if (inCodeBlock) {
    return null;
  }

  const atLineEnd = at === prevText.length || prevText[at] === "\n";
  if (atLineEnd && line.length === match[0].length) {
    // Enter on an empty item: drop the marker instead of adding another.
    return {
      text: prevText.slice(0, lineStart) + prevText.slice(at),
      selection: { start: lineStart, end: lineStart },
    };
  }

  const [, lead, bullet, number, delimiter, space, task] = match;
  const marker = bullet ?? `${Number(number) + 1}${delimiter}`;
  const prefix = `${lead}${marker}${space}${task ? "[ ] " : ""}`;
  const cursor = at + 1 + prefix.length;
  return {
    text: nextText.slice(0, at + 1) + prefix + nextText.slice(at + 1),
    selection: { start: cursor, end: cursor },
  };
}
