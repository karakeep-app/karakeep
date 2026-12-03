import type { ZTagStyle } from "../types/users";

/**
 * Ensures exactly ONE leading #
 */
export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#+/, ""); // strip every leading #
}

export type TagStyle = ZTagStyle;

export function getTagStylePrompt(style: TagStyle): string {
  switch (style) {
    case "lowercase-hyphens":
      return "- Use lowercase letters with hyphens between words (e.g., 'machine-learning', 'web-development')";
    case "lowercase-spaces":
      return "- Use lowercase letters with spaces between words (e.g., 'machine learning', 'web development')";
    case "lowercase-underscores":
      return "- Use lowercase letters with underscores between words (e.g., 'machine_learning', 'web_development')";
    case "titlecase-spaces":
      return "- Use title case with spaces between words (e.g., 'Machine Learning', 'Web Development')";
    case "titlecase-hyphens":
      return "- Use title case with hyphens between words (e.g., 'Machine-Learning', 'Web-Development')";
    case "camelCase":
      return "- Use camelCase format (e.g., 'machineLearning', 'webDevelopment')";
    case "as-generated":
    default:
      return "";
  }
}

export interface TagPlaceholderTag {
  name: string;
  numBookmarksByAttachedType: Record<string, number>;
}

function formatTagList(tags: TagPlaceholderTag[]) {
  return `[${tags.map((tag) => tag.name).join(", ")}]`;
}

/**
 * Expands the $tags / $aiTags / $userTags placeholders of a prompt.
 *
 * $aiTags holds the tags only the AI attached, $userTags the ones a human
 * attached. A tag that got both stays a user tag.
 */
export function expandTagPlaceholders(
  text: string,
  tags: TagPlaceholderTag[],
): string {
  const aiTags = tags.filter(
    (tag) =>
      (tag.numBookmarksByAttachedType.ai ?? 0) > 0 &&
      (tag.numBookmarksByAttachedType.human ?? 0) === 0,
  );
  const userTags = tags.filter(
    (tag) => (tag.numBookmarksByAttachedType.human ?? 0) > 0,
  );

  return text
    .replaceAll("$tags", formatTagList(tags))
    .replaceAll("$aiTags", formatTagList(aiTags))
    .replaceAll("$userTags", formatTagList(userTags));
}

export function getCuratedTagsPrompt(curatedTags?: string[]): string {
  if (curatedTags && curatedTags.length > 0) {
    return `- ONLY use tags from this predefined list: [${curatedTags.join(", ")}]. Do not create any new tags outside this list. If no tags fit, don't emit any.`;
  }
  return "";
}

export function getPotentialRelevantTagsPrompt(
  potentialRelevantTags?: string[],
): string {
  if (potentialRelevantTags && potentialRelevantTags.length > 0) {
    return `- Similar bookmarks were tagged with the following tags (reuse if possible, ignore if irrelevant): ${potentialRelevantTags.join(", ")}`;
  }
  return "";
}
