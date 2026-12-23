import { describe, expect, it } from "vitest";
import type { McpTool } from "@frontlit/api-contract";
import {
  draftOf,
  inputsOf,
  newDrafts,
  toolFields,
  usedPlaceholders,
} from "./mcp-tool-inputs";

const fields = toolFields({
  inputSchema: {
    properties: {
      query: { type: "string", description: "What to find" },
      limit: { type: "integer" },
      filters: { type: "array" },
    },
    required: ["query"],
  },
} as unknown as McpTool);

describe("tool inputs", () => {
  it("leaves optional inputs out of a new tool", () => {
    expect(inputsOf(fields, newDrafts(fields))).toEqual({ query: { by: "ai" } });
  });

  it("keeps saved inputs when editing them", () => {
    const inputs = {
      query: { by: "team", value: "{{requester.email}}" },
      limit: { by: "team", value: 5 },
      filters: { by: "team", value: [{ value: "{{requester.accountId}}" }] },
    } as const;
    const drafts = Object.fromEntries(
      fields.map((field) => [
        field.name,
        draftOf(field, inputs[field.name as keyof typeof inputs] as never),
      ]),
    );
    expect(drafts.query.source).toBe("requester.email");
    expect(inputsOf(fields, drafts)).toEqual(inputs);
    expect(usedPlaceholders(drafts)).toEqual([
      "requester.email",
      "requester.accountId",
    ]);
  });

  it("explains a value of the wrong kind", () => {
    const wrong = (name: string) => () =>
      inputsOf(fields, { [name]: { source: "fixed", text: "five" } });
    expect(wrong("limit")).toThrow("has to be a number");
    expect(wrong("filters")).toThrow("valid JSON");
  });
});
