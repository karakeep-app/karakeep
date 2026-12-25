export interface Bookmark {
  id: string;
  title: string | null;
  content: {
    type: string;
    title: string;
    url?: string;
    text?: string;
    htmlContent?: string;
    description?: string;
  };
  tags: Array<{ name: string; attachedBy?: "ai" | "human" }>;
}

export interface ComparisonResult {
  bookmark: Bookmark;
  modelA: string;
  modelATags: string[];
  modelB: string;
  modelBTags: string[];
}
