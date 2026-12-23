"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type { ChannelTool, McpConnection, McpDataScope } from "@frontlit/api-contract";
import {
  listChannelTools,
  listMcpConnections,
  removeChannelTool,
  type ChannelConnection,
} from "@/lib/api";
import { Banner } from "@/components/workspace/banner";
import { ChannelToolForm } from "@/components/workspace/channel-tool-form";
import { DeleteConfirm } from "@/components/workspace/delete-confirm";
import { Badge } from "@/components/ui/codelit/badge";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";

const SCOPE_SUMMARIES: Record<McpDataScope, string> = {
  public: "AI runs it for anyone.",
  requester:
    "AI runs it for customers signed in to your product. A teammate runs it for anyone else.",
  internal: "A teammate runs it.",
};

/** What a channel's AI can look up in connected MCP servers. */
export function ChannelToolsCard({
  channel,
  canWrite,
}: {
  channel: ChannelConnection;
  canWrite: boolean;
}) {
  const [tools, setTools] = useState<ChannelTool[] | null>(null);
  const [supported, setSupported] = useState(true);
  const [connections, setConnections] = useState<McpConnection[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** The tool being changed, or "new". */
  const [editing, setEditing] = useState<string | null>(null);
  const { connectionId } = channel;

  const load = useCallback(async () => {
    const [attached, { items }] = await Promise.all([
      listChannelTools(connectionId),
      listMcpConnections(),
    ]);
    setTools(attached.items);
    setSupported(attached.supported);
    setConnections(items);
  }, [connectionId]);
  useEffect(() => {
    load().catch((e) =>
      setError(e instanceof Error ? e.message : "Unable to load the lookups."),
    );
  }, [load]);

  const usable = connections.filter(({ status }) => status === "connected");
  const saved = async () => {
    setEditing(null);
    toast.success("Lookup saved.");
    await load();
  };

  return (
    <Card>
      <CardContent className="space-y-5">
        <div>
          <h2 className="text-base font-semibold">Lookups</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Let AI look things up in your connected MCP servers when your content
            doesn&apos;t have the answer. Your team sees every lookup in the inbox.
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-sm">
            {error}
          </p>
        ) : !tools ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {!supported && (
              <Banner variant="warning">
                Your AI provider can&apos;t use lookups. Choose another one in{" "}
                <Link href="/settings/ai" className="underline">
                  AI settings
                </Link>
                .
              </Banner>
            )}
            {tools.length > 0 && (
              <ul className="divide-y border-y">
                {tools.map((tool) => (
                  <li key={tool.toolId} className="py-4">
                    {editing === tool.toolId ? (
                      <ChannelToolForm
                        channelConnectionId={connectionId}
                        connections={usable}
                        initial={tool}
                        attached={tools}
                        onSaved={saved}
                        onCancel={() => setEditing(null)}
                      />
                    ) : (
                      <ToolSummary
                        tool={tool}
                        connection={connections.find(
                          (item) => item.connectionId === tool.mcpConnectionId,
                        )}
                        canWrite={canWrite}
                        onEdit={() => setEditing(tool.toolId)}
                        onRemove={async () => {
                          try {
                            await removeChannelTool(connectionId, tool.toolId);
                            await load();
                          } catch (e) {
                            toast.error(
                              e instanceof Error ? e.message : "Couldn't remove it.",
                            );
                          }
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editing === "new" ? (
              <ChannelToolForm
                channelConnectionId={connectionId}
                connections={usable}
                attached={tools}
                onSaved={saved}
                onCancel={() => setEditing(null)}
              />
            ) : usable.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <Link href="/settings/integrations" className="underline">
                  Connect an MCP server
                </Link>{" "}
                to add a lookup.
              </p>
            ) : (
              canWrite &&
              supported && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing("new")}
                >
                  Add a lookup
                </Button>
              )
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ToolSummary({
  tool,
  connection,
  canWrite,
  onEdit,
  onRemove,
}: {
  tool: ChannelTool;
  connection?: McpConnection;
  canWrite: boolean;
  onEdit: () => void;
  onRemove: () => Promise<void>;
}) {
  const offered = connection?.tools.find(({ name }) => name === tool.toolName);
  const name = offered?.title || tool.toolName;
  const problem = !offered
    ? "The server doesn't offer this tool any more."
    : offered.needsReview
      ? "The server changed this tool, so AI doesn't use it."
      : connection?.status !== "connected"
        ? "The server has to be reconnected, so AI doesn't use this."
        : null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-medium break-words">{name}</h3>
          {problem && <Badge variant="warning">Paused</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          {connection?.name} · {SCOPE_SUMMARIES[tool.dataScope]}
        </p>
        {problem && (
          <p className="text-sm">
            {problem}{" "}
            {connection && (
              <Link
                href={`/settings/integrations/mcp/${connection.connectionId}`}
                className="underline"
              >
                Open {connection.name}
              </Link>
            )}
          </p>
        )}
      </div>
      {canWrite && (
        <div className="flex gap-2">
          {!problem && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`Edit ${name}`}
              onClick={onEdit}
            >
              Edit
            </Button>
          )}
          <DeleteConfirm
            title={`Remove ${name}?`}
            description="AI stops using it in this channel. The server stays connected."
            confirmLabel="Remove"
            onConfirm={onRemove}
            trigger={
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Remove ${name}`}
              >
                Remove
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}
