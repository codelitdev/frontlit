import type { McpConnection, McpTool } from "@frontlit/api-contract";

export type ServerTools = {
  connection: Pick<McpConnection, "connectionId" | "name">;
  tools: McpTool[];
};

/** The tools that contain every word someone typed, in their name, description
 * or server. Those that only read come first or last. */
export function searchTools(
  servers: ServerTools[],
  query: string,
  readOnly: "first" | "last",
): ServerTools[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return servers
    .map(({ connection, tools }) => ({
      connection,
      tools: tools
        .filter(({ name, title, description }) => {
          const text = [name, title, description, connection.name]
            .join(" ")
            .toLowerCase();
          return words.every((word) => text.includes(word));
        })
        .sort((a, b) => {
          const readersFirst = Number(b.readOnlyHint) - Number(a.readOnlyHint);
          return readOnly === "first" ? readersFirst : -readersFirst;
        }),
    }))
    .filter(({ tools }) => tools.length > 0);
}
