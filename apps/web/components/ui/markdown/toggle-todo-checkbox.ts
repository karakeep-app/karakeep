/**
 * Toggles the task checkbox at `checkboxIndex` in a markdown note.
 *
 * The index counts the checkboxes that remark-gfm renders, in document order:
 * unordered and ordered task list items count, while lines inside fenced code
 * blocks do not.
 */
export function toggleTodoCheckbox(
  markdown: string,
  checkboxIndex: number,
): string {
  const lines = markdown.split("\n");
  const fencePattern = /^\s*(?:>\s*)*(`{3,}|~{3,})/;
  const taskPattern = /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(\])/;
  let fence: { char: string; length: number } | null = null;
  let index = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = fencePattern.exec(line);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.char &&
        fenceMatch[1].length >= fence.length &&
        line.slice(fenceMatch[0].length).trim() === ""
      ) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }

    const match = taskPattern.exec(line);
    if (!match) {
      continue;
    }
    if (index === checkboxIndex) {
      const prefix = line.slice(0, match[1].length);
      const suffix = line.slice(match[1].length + 1);
      const nextState = match[2] === " " ? "x" : " ";
      lines[i] = `${prefix}${nextState}${suffix}`;
      return lines.join("\n");
    }
    index++;
  }
  return markdown;
}
