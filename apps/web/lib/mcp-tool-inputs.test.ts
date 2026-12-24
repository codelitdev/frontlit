import { describe, expect, it } from "vitest";
import type { McpTool } from "@frontlit/api-contract";
import {
  argsOf,
  draftOf,
  inputsOf,
  newDrafts,
  textsOf,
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

describe("a suggested call", () => {
  it("offers a choice when only some values are allowed", () => {
    const options = toolFields({
      inputSchema: {
        properties: {
          urgent: { type: "boolean" },
          kind: { type: "string", enum: ["bug", "idea"] },
          title: { type: "string" },
        },
      },
    }).map((field) => field.options);
    expect(options).toEqual([["true", "false"], ["bug", "idea"], null]);
  });

  it("comes back unchanged when nobody edits it", () => {
    const args = { query: "a\nb", filters: [{ value: "x" }] };
    expect(argsOf(fields, textsOf(fields, args))).toEqual(args);
  });

  it("leaves out an optional input that someone cleared", () => {
    expect(argsOf(fields, { query: "a", limit: "" })).toEqual({ query: "a" });
  });

  it("says which input is missing or wrong", () => {
    expect(() => argsOf(fields, { query: "" })).toThrow("query");
    expect(() => argsOf(fields, { query: "a", limit: "many" })).toThrow("limit");
  });
});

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

describe("an automation's inputs", () => {
  it("start as fixed values, since AI doesn't fill them in", () => {
    const drafts = newDrafts(fields, "fixed");
    expect(drafts.query.source).toBe("fixed");
    expect(drafts.limit.source).toBe("none");
  });

  it("keep what AI should write", () => {
    const input = { by: "ai", instructions: "A summary" } as const;
    expect(inputsOf([fields[0]], { query: draftOf(fields[0], input) })).toEqual({
      query: input,
    });
  });

  it("come back as the detail that was saved", () => {
    expect(draftOf(fields[0], { by: "team", value: "{{lead.page}}" }).source).toBe(
      "lead.page",
    );
  });
});
