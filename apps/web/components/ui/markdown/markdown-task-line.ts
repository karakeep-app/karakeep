const TASK_MARKER_PATTERN =
  /^([ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+\[)( |x|X)(\])/;

// Toggle the task marker on a specific 1-based markdown source line. The
// rendered checkbox knows its list item's source line, so code block text and
// other task markers are never touched.
export function toggleTaskAtLine(markdown: string, line: number): string {
  if (!Number.isInteger(line) || line < 1) return markdown;
  const lines = markdown.split("\n");
  const index = line - 1;
  if (index >= lines.length) return markdown;
  const current = lines[index] ?? "";
  const next = current.replace(
    TASK_MARKER_PATTERN,
    (_match, prefix: string, state: string, suffix: string) => {
      const nextState = state.toLowerCase() === "x" ? " " : "x";
      return `${prefix}${nextState}${suffix}`;
    },
  );
  if (next === current) return markdown;
  lines[index] = next;
  return lines.join("\n");
}
