import { compile } from "html-to-text";

let compiledConvert: ReturnType<typeof compile> | undefined;

/**
 * Converts HTML content to plain text
 */
export function htmlToPlainText(htmlContent: string): string {
  if (!htmlContent) {
    return "";
  }

  compiledConvert ??= compile({
    selectors: [{ selector: "img", format: "skip" }],
  });

  // TODO, we probably should also remove singlefile inline images from the content
  return compiledConvert(htmlContent);
}
