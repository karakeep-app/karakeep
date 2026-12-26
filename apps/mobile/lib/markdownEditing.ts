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

export type InlineStyle = "bold" | "italic" | "strikethrough" | "code";

const MARKERS = { bold: "**", italic: "_", strikethrough: "~~", code: "`" };

function findStyled(text: string, style: InlineStyle) {
  const ranges = parseMarkdown(text);
  return ranges
    .filter(({ type }) => type === style)
    .map(({ start, length }) => ({
      start,
      end: start + length,
      // Code can be written with any number of backticks.
      size:
        style === "code"
          ? ranges.find(
              (r) => r.type === "syntax" && r.start + r.length === start,
            )!.length
          : MARKERS[style].length,
    }));
}

/**
 * Removes the style from everything the selection touches. If nothing there has
 * it, it's added to the selection. A cursor at the end of styled text moves out
 * of it instead, to continue without the style, and back in if toggled again.
 */
export function toggleStyle(
  text: string,
  selection: Selection,
  style: InlineStyle,
): EditResult {
  let { start, end } = selection;
  const selected = text.slice(start, end);
  if (selected.trim()) {
    // Markers have no effect next to a space.
    start = selection.end - selected.trimStart().length;
    end = selection.start + selected.trimEnd().length;
  }

  const styled = findStyled(text, style);
  const previous = styled.find((range) => range.end + range.size === start);
  if (start === end && previous) {
    return { text, selection: { start: previous.end, end: previous.end } };
  }

  let touched = styled.filter(
    (range) =>
      range.start - range.size < Math.max(end, start + 1) &&
      range.end + range.size > start,
  );
  if (touched.length === 0) {
    // The parser skips markers around nothing or several lines, so it's asked
    // again with a letter in place of the selection.
    touched = findStyled(`${text.slice(0, start)}x${text.slice(end)}`, style)
      .filter((range) => range.start <= start && range.end > start)
      .map((range) => ({ ...range, end: range.end - 1 + end - start }));
  }

  const last = touched.at(-1);
  if (
    last &&
    start === end &&
    last.start < start &&
    /^[*_~]*$/.test(text.slice(start, last.end))
  ) {
    const cursor = last.end + last.size;
    // Keyboards add a space after a suggested word, which has to go outside too.
    const wordEnd = text.slice(0, last.end).trimEnd().length;
    return {
      text:
        text.slice(0, wordEnd) +
        text.slice(last.end, cursor) +
        text.slice(wordEnd, last.end) +
        text.slice(cursor),
      selection: { start: cursor, end: cursor },
    };
  }

  if (touched.length > 0) {
    const cuts = touched
      .flatMap(({ start, end, size }) => [
        { at: start - size, size },
        { at: end, size },
      ])
      .sort((a, b) => b.at - a.at);
    const mapPosition = (pos: number) =>
      cuts.reduce(
        (acc, { at, size }) => acc - Math.min(Math.max(pos - at, 0), size),
        pos,
      );
    return {
      text: cuts.reduce(
        (acc, { at, size }) => acc.slice(0, at) + acc.slice(at + size),
        text,
      ),
      selection: { start: mapPosition(start), end: mapPosition(end) },
    };
  }

  // `_` has no effect inside a word and clashes with other underscores.
  const needsStar =
    isWordChar(text[start - 1]) ||
    isWordChar(text[end]) ||
    text.slice(Math.max(start - 1, 0), end + 1).includes("_");
  const marker = style === "italic" && needsStar ? "*" : MARKERS[style];
  return {
    text:
      text.slice(0, start) +
      marker +
      text.slice(start, end) +
      marker +
      text.slice(end),
    selection: { start: start + marker.length, end: end + marker.length },
  };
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
