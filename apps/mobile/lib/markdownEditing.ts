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

type InlineStyle = "bold" | "italic" | "strikethrough";

const MARKERS_RE = /^[*_~]*$/;

function moveCursor(text: string, cursor: number): EditResult {
  return { text, selection: { start: cursor, end: cursor } };
}

/** Leaves out spaces at the edges, unless there's nothing else selected. */
function trimSelection(text: string, selection: Selection): Selection {
  const selected = text.slice(selection.start, selection.end);
  if (!selected.trim()) {
    return selection;
  }
  return {
    start: selection.end - selected.trimStart().length,
    end: selection.start + selected.trimEnd().length,
  };
}

/** Wraps the selection in markers, keeping the same text selected. */
function wrap(
  text: string,
  { start, end }: Selection,
  marker: string,
): EditResult {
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

/** Removes the `size` characters at each position in `cuts`. */
function removeMarkers(
  text: string,
  selection: Selection,
  cuts: number[],
  size: number,
): EditResult {
  const mapPosition = (pos: number) =>
    cuts.reduce(
      (acc, cut) => acc - Math.min(Math.max(pos - cut, 0), size),
      pos,
    );
  return {
    text: [...cuts]
      .sort((a, b) => b - a)
      .reduce((acc, cut) => acc.slice(0, cut) + acc.slice(cut + size), text),
    selection: {
      start: mapPosition(selection.start),
      end: mapPosition(selection.end),
    },
  };
}

/**
 * Finds the styled text that the selection fills or, for a cursor, that ends at
 * it. Other markers in between are fine, so `word` fills the bold in
 * `**_word_**`.
 */
function findStyled(text: string, selection: Selection, style: InlineStyle) {
  // Leave out markers that are part of the selection.
  let { start, end } = selection;
  while (
    end - start >= 2 &&
    text[start] === text[end - 1] &&
    MARKERS_RE.test(text[start]!)
  ) {
    start++;
    end--;
  }

  // The selection is swapped for a letter, so the parser also pairs up markers
  // around nothing or around several lines.
  const lineStart = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  const before = text.slice(lineStart, start);
  const after = text.slice(end).split("\n", 1)[0]!;
  const at = before.length;
  for (const range of parseMarkdown(`${before}x${after}`)) {
    const rangeEnd = range.start + range.length;
    if (
      range.type === style &&
      range.start <= at &&
      rangeEnd > at &&
      MARKERS_RE.test(after.slice(0, rangeEnd - at - 1))
    ) {
      return {
        start: lineStart + range.start,
        end: end + rangeEnd - at - 1,
        isFilled: MARKERS_RE.test(before.slice(range.start)),
      };
    }
  }
  return null;
}

/**
 * Removes the style from the part of `range` that's selected. It's removed from
 * all of it for a cursor, or if the rest can't be styled on its own because the
 * selection cuts through other formatting.
 */
function removeFromPart(
  text: string,
  selection: Selection,
  style: InlineStyle,
  range: Selection,
  ranges: Selection[],
): EditResult {
  const { start, end } = selection;
  const size = style === "italic" ? 1 : 2;
  const plain = removeMarkers(
    text,
    selection,
    [range.start - size, range.end],
    size,
  );
  const cutsThroughOther = ranges.some(
    (other) =>
      other !== range &&
      other.start >= range.start &&
      other.end <= range.end &&
      other.start < end &&
      other.end > start &&
      (other.start <= start || other.end >= end),
  );
  if (start === end || cutsThroughOther) {
    return plain;
  }

  const styleRest = (from: number, to: number) => {
    if (!plain.text.slice(from, to).trim()) {
      return 0;
    }
    const rest = trimSelection(plain.text, { start: from, end: to });
    const marker = styleMarker({ text: plain.text, selection: rest }, style);
    plain.text = wrap(plain.text, rest, marker).text;
    return 2 * size;
  };
  // The end goes first, so that the positions before it stay the same.
  styleRest(plain.selection.end, range.end - size);
  const added = styleRest(range.start - size, plain.selection.start);
  return {
    text: plain.text,
    selection: {
      start: plain.selection.start + added,
      end: plain.selection.end + added,
    },
  };
}

/**
 * Removes the style if the selection already has it, and adds it otherwise. A
 * cursor at the end of styled text moves out of it, or back in if it's just
 * after it, to continue without or with the style.
 */
export function toggleStyle(
  text: string,
  selection: Selection,
  style: InlineStyle,
): EditResult {
  // Markers have no effect next to a space.
  selection = trimSelection(text, selection);
  let { start, end } = selection;
  const size = style === "italic" ? 1 : 2;

  const ranges = parseMarkdown(text)
    .filter(({ type }) => type !== "syntax")
    .map(({ type, start, length }) => ({ type, start, end: start + length }));
  const styledRanges = ranges.filter(({ type }) => type === style);
  const touched = styledRanges.filter(
    (range) => range.start < end && range.end > start,
  );
  // With several styled parts, the outer markers don't belong together.
  const styled = touched.length > 1 ? null : findStyled(text, selection, style);
  if (styled?.isFilled) {
    return removeMarkers(
      text,
      selection,
      [styled.start - size, styled.end],
      size,
    );
  }
  if (start === end) {
    if (styled) {
      const cursor = styled.end + size;
      // Keyboards add a space after a suggested word. The closing marker has no
      // effect after it, so it goes before.
      const wordEnd = text.slice(0, styled.end).trimEnd().length;
      const spaces = text.slice(wordEnd, styled.end);
      const marker = text.slice(styled.end, cursor);
      return moveCursor(
        text.slice(0, wordEnd) + marker + spaces + text.slice(cursor),
        cursor,
      );
    }
    if (styledRanges.some((range) => range.end + size === start)) {
      return moveCursor(text, start - size);
    }
  }
  const outer = styledRanges.find(
    (range) => range.start <= start && range.end >= end,
  );
  if (outer) {
    return removeFromPart(text, selection, style, outer, ranges);
  }

  // Styled parts would clash with the new markers, so they're merged into them,
  // including those that are only partly selected.
  for (const range of touched) {
    start = Math.min(start, range.start - size);
    end = Math.max(end, range.end + size);
  }
  const plain = removeMarkers(
    text,
    { start, end },
    touched.flatMap((range) => [range.start - size, range.end]),
    size,
  );
  return wrap(plain.text, plain.selection, styleMarker(plain, style));
}

function styleMarker({ text, selection }: EditResult, style: InlineStyle) {
  switch (style) {
    case "bold":
      return "**";
    case "strikethrough":
      return "~~";
    case "italic": {
      // `_` has no effect inside a word and clashes with other underscores.
      const { start, end } = selection;
      return isWordChar(text[start - 1]) ||
        isWordChar(text[end]) ||
        text.slice(Math.max(start - 1, 0), end + 1).includes("_")
        ? "*"
        : "_";
    }
  }
}

/**
 * Toggles inline code. Code that contains backticks gets a longer run of them
 * around it, and a space where the two would touch.
 */
export function toggleCode(text: string, selection: Selection): EditResult {
  let { start, end } = selection;

  let ticksBefore = 0;
  while (text[start - 1 - ticksBefore] === "`") {
    ticksBefore++;
  }
  let ticksAfter = 0;
  while (text[end + ticksAfter] === "`") {
    ticksAfter++;
  }

  const unwrap = (from: number, to: number, code: string) => {
    const inner = /^ [^]*`[^]* $/.test(code) ? code.slice(1, -1) : code;
    return {
      text: text.slice(0, from) + inner + text.slice(to),
      selection: { start: from, end: from + inner.length },
    };
  };
  if (ticksBefore > 0 && ticksBefore === ticksAfter) {
    return unwrap(
      start - ticksBefore,
      end + ticksAfter,
      text.slice(start, end),
    );
  }

  ({ start, end } = trimSelection(text, selection));
  const selected = text.slice(start, end);
  const whole = /^(`+)(?!`)([^]*[^`])\1$/.exec(selected);
  if (whole && !whole[2]!.match(/`+/g)?.includes(whole[1]!)) {
    return unwrap(start, end, whole[2]!);
  }

  for (const range of parseMarkdown(text)) {
    if (range.type !== "code") {
      continue;
    }
    const codeEnd = range.start + range.length;
    // As with the other styles, a cursor moves out of the code or back in.
    if (start === end && codeEnd === start) {
      return moveCursor(text, start + ticksAfter);
    }
    if (start === end && codeEnd === start - ticksBefore) {
      return moveCursor(text, codeEnd);
    }
    if (range.start <= start && codeEnd >= end) {
      let ticks = 0;
      while (text[codeEnd + ticks] === "`") {
        ticks++;
      }
      return unwrap(
        range.start - ticks,
        codeEnd + ticks,
        text.slice(range.start, codeEnd),
      );
    }
  }

  const runs = selected.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
  const pad = selected.startsWith("`") || selected.endsWith("`") ? " " : "";
  const code = pad + selected + pad;
  return wrap(
    text.slice(0, start) + code + text.slice(end),
    { start, end: start + code.length },
    fence,
  );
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
