import { describe, inject } from "vitest";

import { crawlerTests } from "./crawlerTests";

describe("Crawler Tests (remote)", () => {
  crawlerTests(inject("karakeepRemotePort"));
});
