import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockClient, mockTool } = vi.hoisted(() => ({
  mockClient: {
    POST: vi.fn(),
  },
  mockTool: vi.fn(),
}));

vi.mock("./shared", () => ({
  karakeepClient: mockClient,
  registerTool: mockTool,
}));

import { submitFeedbackHandler } from "./feedback";
import { textOf } from "./testUtils";

describe("submit-feedback", () => {
  beforeEach(() => {
    mockClient.POST.mockReset();
  });

  it("registers the tool", () => {
    expect(mockTool).toHaveBeenCalledWith(
      "submit-feedback",
      expect.anything(),
      submitFeedbackHandler,
    );
  });

  it("submits the report and returns the reference id", async () => {
    mockClient.POST.mockResolvedValue({ data: { reportId: "report_1" } });

    const result = await submitFeedbackHandler({
      category: "bug",
      description: "Saving a bookmark from the MCP server fails.",
    });

    expect(mockClient.POST).toHaveBeenCalledWith("/problem-reports", {
      body: {
        category: "bug",
        description: "Saving a bookmark from the MCP server fails.",
        diagnostics: {
          userAgent: expect.stringMatching(/^karakeep-mcp\//),
          clientTimestamp: expect.any(String),
        },
      },
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("report_1");
  });

  it("surfaces server errors", async () => {
    mockClient.POST.mockResolvedValue({
      error: {
        code: "PRECONDITION_FAILED",
        message: "Problem reports are not enabled on this server",
      },
    });

    const result = await submitFeedbackHandler({
      category: "other",
      description: "This server doesn't accept reports.",
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("not enabled");
  });
});
