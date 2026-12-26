import type { MarkdownRange } from "@expensify/react-native-live-markdown/src/commonTypes";

// A small, line-based CommonMark/GFM highlighter for the live markdown editor.
// It runs as a worklet on the UI thread on every keystroke, so it trades full
// spec compliance for being fast and predictable: inline styles never span
// lines, and every heading level is rendered with the same `h1` style.

const MAX_PARSABLE_LENGTH = 100_000;

// Masks characters that were already consumed (code spans, URLs, emphasis
// delimiters) so later inline passes can't match inside them.
// A private-use character, so it never collides with real input.
const MASK = "\uE000";

function maskRange(masked: string[], start: number, end: number) {
  "worklet";
  for (let i = start; i < end; i++) {
    masked[i] = MASK;
  }
}

export function isWordChar(ch: string | undefined) {
  "worklet";
  // Non-ASCII characters count as word characters.
  return (
    ch !== undefined &&
    ch !== MASK &&
    (/[A-Za-z0-9]/.test(ch) || ch.charCodeAt(0) > 127)
  );
}

function parseDelimited(
  masked: string[],
  offset: number,
  ranges: MarkdownRange[],
  re: RegExp,
  delimLength: number,
  types: MarkdownRange["type"][],
  intraword: boolean,
) {
  "worklet";
  const text = masked.join("");
  re.lastIndex = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    // `_` doesn't open or close emphasis inside a word (snake_case_names).
    if (!intraword && (isWordChar(text[start - 1]) || isWordChar(text[end]))) {
      re.lastIndex = start + 1;
      continue;
    }
    const contentLength = match[0].length - 2 * delimLength;
    ranges.push({ type: "syntax", start: offset + start, length: delimLength });
    for (const type of types) {
      ranges.push({
        type,
        start: offset + start + delimLength,
        length: contentLength,
      });
    }
    ranges.push({
      type: "syntax",
      start: offset + end - delimLength,
      length: delimLength,
    });
    maskRange(masked, start, start + delimLength);
    maskRange(masked, end - delimLength, end);
  }
}

function parseInline(
  input: string,
  start: number,
  end: number,
  ranges: MarkdownRange[],
) {
  "worklet";
  if (start >= end) {
    return;
  }
  const masked = input.slice(start, end).split("");
  let text = masked.join("");
  let match;

  // Code spans first: nothing else is parsed inside them. The lookbehind stops
  // a long run of backticks from being retried from each one.
  const codeRe = /(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;
  while ((match = codeRe.exec(text)) !== null) {
    const delim = match[1]!.length;
    const s = match.index;
    ranges.push({ type: "syntax", start: start + s, length: delim });
    ranges.push({
      type: "code",
      start: start + s + delim,
      length: match[2]!.length,
    });
    ranges.push({
      type: "syntax",
      start: start + s + delim + match[2]!.length,
      length: delim,
    });
    maskRange(masked, s, s + match[0].length);
  }

  // Links and images: [label](url "title"). The label stays styleable, the
  // rest is syntax. Labels can't contain `[` and URLs are capped, or a line full
  // of unclosed links would be rescanned from every one.
  text = masked.join("");
  const linkRe =
    /(!?\[)([^[\]\uE000]+)(\]\([^)\s\uE000]{0,2000}(?:\s+"[^"\uE000]*")?\))/g;
  while ((match = linkRe.exec(text)) !== null) {
    const s = match.index;
    const open = match[1]!.length;
    const label = match[2]!.length;
    ranges.push({ type: "syntax", start: start + s, length: open });
    ranges.push({ type: "link", start: start + s + open, length: label });
    ranges.push({
      type: "syntax",
      start: start + s + open + label,
      length: match[3]!.length,
    });
    maskRange(masked, s, s + open);
    maskRange(masked, s + open + label, s + match[0].length);
  }

  // Bare URLs. Masked so underscores in them aren't read as emphasis.
  text = masked.join("");
  const urlRe = /<?\bhttps?:\/\/[^\s<>\uE000]*[^\s<>\uE000.,;:!?'")\]]>?/g;
  while ((match = urlRe.exec(text)) !== null) {
    ranges.push({
      type: "link",
      start: start + match.index,
      length: match[0].length,
    });
    maskRange(masked, match.index, match.index + match[0].length);
  }

  // Escaped characters are literal, so they can't open or close emphasis.
  text = masked.join("");
  const escapeRe = /\\[*_~\\]/g;
  while ((match = escapeRe.exec(text)) !== null) {
    maskRange(masked, match.index, match.index + 2);
  }

  // Emphasis, longest delimiters first so `***x***` isn't read as `*` + `**`.
  // Lengths are capped because an unclosed delimiter is searched to the limit.
  parseDelimited(
    masked,
    start,
    ranges,
    /\*\*\*(?=[^\s*])[^\n]{0,1000}?[^\s*]\*\*\*|\*\*\*[^\s*]\*\*\*/g,
    3,
    ["bold", "italic"],
    true,
  );
  parseDelimited(
    masked,
    start,
    ranges,
    /___(?=[^\s_])[^\n]{0,1000}?[^\s_]___|___[^\s_]___/g,
    3,
    ["bold", "italic"],
    false,
  );
  parseDelimited(
    masked,
    start,
    ranges,
    /\*\*(?=[^\s*])[^\n]{0,1000}?[^\s]\*\*|\*\*[^\s*]\*\*/g,
    2,
    ["bold"],
    true,
  );
  parseDelimited(
    masked,
    start,
    ranges,
    /__(?=[^\s_])[^\n]{0,1000}?[^\s]__|__[^\s_]__/g,
    2,
    ["bold"],
    false,
  );
  parseDelimited(
    masked,
    start,
    ranges,
    /~~(?=[^\s~])[^\n]{0,1000}?[^\s~]~~|~~[^\s~]~~/g,
    2,
    ["strikethrough"],
    true,
  );
  parseDelimited(
    masked,
    start,
    ranges,
    /\*(?=[^\s*])[^\n*]*?[^\s*]\*|\*[^\s*]\*/g,
    1,
    ["italic"],
    true,
  );
  parseDelimited(
    masked,
    start,
    ranges,
    /_(?=[^\s_])[^\n_]*?[^\s_]_|_[^\s_]_/g,
    1,
    ["italic"],
    false,
  );
}

function rangePriority(type: MarkdownRange["type"]) {
  "worklet";
  switch (type) {
    case "blockquote":
      return 2;
    case "h1":
      return 1;
    default:
      return 0;
  }
}

export function parseMarkdown(input: string): MarkdownRange[] {
  "worklet";
  if (input.length > MAX_PARSABLE_LENGTH) {
    return [];
  }

  // Regexes are declared inside the worklet: closures captured from module
  // scope are serialized to the UI runtime, and RegExp objects don't survive.
  const fenceRe = /^ {0,3}(`{3,}|~{3,})/;
  const headingRe = /^( {0,3}#{1,6})([ \t]+|$)/;
  const hrRe = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const blockquoteRe = /^ {0,3}>[ \t]?/;
  const listRe = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;

  const ranges: MarkdownRange[] = [];
  const lines = input.split("\n");
  let fence: string | null = null;
  let fenceContentStart = 0;
  let lineStart = 0;

  for (const line of lines) {
    const lineEnd = lineStart + line.length;

    if (fence !== null) {
      const closing = fenceRe.exec(line);
      if (
        closing &&
        closing[1]![0] === fence[0] &&
        closing[1]!.length >= fence.length &&
        line.slice(closing[0].length).trim() === ""
      ) {
        if (lineStart - 1 > fenceContentStart) {
          ranges.push({
            type: "pre",
            start: fenceContentStart,
            length: lineStart - 1 - fenceContentStart,
          });
        }
        ranges.push({ type: "syntax", start: lineStart, length: line.length });
        fence = null;
      }
      lineStart = lineEnd + 1;
      continue;
    }

    const opening = fenceRe.exec(line);
    if (opening) {
      fence = opening[1]!;
      fenceContentStart = lineEnd + 1;
      ranges.push({ type: "syntax", start: lineStart, length: line.length });
      lineStart = lineEnd + 1;
      continue;
    }

    if (hrRe.test(line)) {
      ranges.push({ type: "syntax", start: lineStart, length: line.length });
      lineStart = lineEnd + 1;
      continue;
    }

    let contentStart = lineStart;
    let rest = line;

    let depth = 0;
    let quote;
    while ((quote = blockquoteRe.exec(rest)) !== null) {
      depth++;
      ranges.push({
        type: "syntax",
        start: contentStart,
        length: quote[0].length,
      });
      contentStart += quote[0].length;
      rest = rest.slice(quote[0].length);
    }
    if (depth > 0) {
      ranges.push({
        type: "blockquote",
        start: lineStart,
        length: line.length,
        depth,
      });
    }

    const heading = headingRe.exec(rest);
    if (heading) {
      ranges.push({
        type: "syntax",
        start: contentStart,
        length: heading[0].length,
      });
      contentStart += heading[0].length;
      if (lineEnd > contentStart) {
        ranges.push({
          type: "h1",
          start: contentStart,
          length: lineEnd - contentStart,
        });
      }
    } else {
      const list = listRe.exec(rest);
      if (list) {
        ranges.push({
          type: "syntax",
          start: contentStart,
          length: list[0].length,
        });
        contentStart += list[0].length;
      }
    }

    parseInline(input, contentStart, lineEnd, ranges);
    lineStart = lineEnd + 1;
  }

  // An unclosed fence runs to the end of the document, like CommonMark.
  if (fence !== null && input.length > fenceContentStart) {
    ranges.push({
      type: "pre",
      start: fenceContentStart,
      length: input.length - fenceContentStart,
    });
  }

  return ranges.sort(
    (a, b) =>
      a.start - b.start ||
      b.length - a.length ||
      rangePriority(b.type) - rangePriority(a.type),
  );
}
