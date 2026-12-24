import { describe, expect, it } from "vitest";
import type { McpTool } from "@frontlit/api-contract";
import { searchTools } from "./mcp-tool-search";

const tool = (name: string, description: string, readOnlyHint = false) =>
  ({ name, title: null, description, readOnlyHint }) as McpTool;
const servers = [
  {
    connection: { connectionId: "a", name: "Files" },
    tools: [
      tool("get_media", "Returns one file.", true),
      tool("delete_media", "Moves a file to the trash."),
    ],
  },
  {
    connection: { connectionId: "b", name: "Tracker" },
    tools: [tool("create_issue", "Opens an issue.")],
  },
];
const names = (query: string, readOnly: "first" | "last" = "first") =>
  searchTools(servers, query, readOnly).flatMap(({ tools }) =>
    tools.map(({ name }) => name),
  );

describe("searching tools", () => {
  it("shows all of them at first, with those that only read first or last", () => {
    expect(names("")).toEqual(["get_media", "delete_media", "create_issue"]);
    expect(names(" ", "last")).toEqual(["delete_media", "get_media", "create_issue"]);
  });

  it("finds a tool by its name, description or server, in any order", () => {
    expect(names("DELETE")).toEqual(["delete_media"]);
    expect(names("trash file")).toEqual(["delete_media"]);
    expect(names("tracker")).toEqual(["create_issue"]);
  });

  it("leaves out servers without a match", () => {
    expect(searchTools(servers, "issue", "first")).toHaveLength(1);
    expect(searchTools(servers, "nothing", "first")).toEqual([]);
  });
});
