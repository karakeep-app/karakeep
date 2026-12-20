import { describe, inject } from "vitest";

import { crawlerTests } from "./crawlerTests";

describe("Crawler Tests (local)", () => {
  crawlerTests(inject("karakeepPort"));
});
