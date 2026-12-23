import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";

export type McpHeader = { name: string; value: string };
export const EMPTY_MCP_HEADER: McpHeader = { name: "Authorization", value: "" };

/** The header an MCP server expects its API key in. */
export function McpHeaderFields({
  header,
  onChange,
}: {
  header: McpHeader;
  onChange: (header: McpHeader) => void;
}) {
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="mcp-header-name">Header name</Label>
        <Input
          id="mcp-header-name"
          required
          maxLength={100}
          autoComplete="off"
          value={header.name}
          onChange={(event) => onChange({ ...header, name: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          The server&apos;s documentation says which header carries the key.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mcp-header-value">Header value</Label>
        <Input
          id="mcp-header-value"
          type="password"
          required
          autoComplete="off"
          value={header.value}
          onChange={(event) => onChange({ ...header, value: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          {header.name.trim().toLowerCase() === "authorization"
            ? "Usually the word Bearer, a space, then your key. It's stored encrypted and never shown again."
            : "Your key. It's stored encrypted and never shown again."}
        </p>
      </div>
    </>
  );
}
