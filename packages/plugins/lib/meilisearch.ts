import type { FilterQuery } from "@karakeep/shared/search";
import type { VectorFilterQuery } from "@karakeep/shared/vectorStore";

export function filterToMeiliSearchFilter(
  filter: FilterQuery | VectorFilterQuery,
): string {
  switch (filter.type) {
    case "eq":
      return `${filter.field} = ${JSON.stringify(filter.value)}`;
    case "in":
      return `${filter.field} IN [${filter.values
        .map((v) => JSON.stringify(v))
        .join(",")}]`;
    default: {
      const exhaustiveCheck: never = filter;
      throw new Error(`Unhandled filter type: ${exhaustiveCheck}`);
    }
  }
}
