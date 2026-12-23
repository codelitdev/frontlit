"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type {
  ChannelTool,
  McpConnection,
  McpDataScope,
  McpToolEffect,
} from "@frontlit/api-contract";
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

const SCOPE_SUMMARIES: Record<McpToolEffect, Record<McpDataScope, string>> = {
  lookup: {
    public: "AI runs it for anyone.",
    requester:
      "AI runs it for customers signed in to your product. A teammate runs it for anyone else.",
    internal: "A teammate runs it.",
  },
  action: {
    public: "AI does it for anyone, without approval.",
    requester:
      "AI does it for customers signed in to your product. A teammate approves it for anyone else.",
    internal: "A teammate approves it.",
  },
};

const SECTIONS: Record<
  McpToolEffect,
  { title: string; help: string; add: string; saved: string }
> = {
  lookup: {
    title: "Lookups",
    help: "Let AI look things up in your connected MCP servers when your content doesn't have the answer. Your team sees every lookup in the inbox.",
    add: "Add a lookup",
    saved: "Lookup saved.",
  },
  action: {
    title: "Actions",
    help: "Let AI make changes in your connected MCP servers, such as opening an issue. A teammate approves each one in the inbox, unless you let AI do it alone.",
    add: "Add an action",
    saved: "Action saved.",
  },
};

/** What a channel's AI can do with connected MCP servers. */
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
  /** The tool being changed, or the kind being added. */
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
      setError(e instanceof Error ? e.message : "Unable to load the tools."),
    );
  }, [load]);

  const usable = connections.filter(({ status }) => status === "connected");
  const saved = async (effect: McpToolEffect) => {
    setEditing(null);
    toast.success(SECTIONS[effect].saved);
    await load();
  };

  const remove = async (tool: ChannelTool) => {
    try {
      await removeChannelTool(connectionId, tool.toolId);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't remove it.");
    }
  };

  return (
    <Card>
      <CardContent className="space-y-8">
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
                Your AI provider can&apos;t use lookups or actions. Choose another one
                in{" "}
                <Link href="/settings/ai" className="underline">
                  AI settings
                </Link>
                .
              </Banner>
            )}
            {(["lookup", "action"] as const).map((effect) => {
              const { title, help, add } = SECTIONS[effect];
              const shown = tools.filter((tool) => tool.effect === effect);
              const form = {
                effect,
                channelConnectionId: connectionId,
                connections: usable,
                attached: tools,
                onSaved: () => saved(effect),
                onCancel: () => setEditing(null),
              };
              return (
                <section key={effect} aria-label={title} className="space-y-5">
                  <div>
                    <h2 className="text-base font-semibold">{title}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{help}</p>
                  </div>
                  {shown.length > 0 && (
                    <ul className="divide-y border-y">
                      {shown.map((tool) => (
                        <li key={tool.toolId} className="py-4">
                          {editing === tool.toolId ? (
                            <ChannelToolForm {...form} initial={tool} />
                          ) : (
                            <ToolSummary
                              tool={tool}
                              connection={connections.find(
                                (item) => item.connectionId === tool.mcpConnectionId,
                              )}
                              canWrite={canWrite}
                              onEdit={() => setEditing(tool.toolId)}
                              onRemove={() => remove(tool)}
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {editing === effect ? (
                    <ChannelToolForm {...form} />
                  ) : (
                    canWrite &&
                    supported &&
                    usable.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditing(effect)}
                      >
                        {add}
                      </Button>
                    )
                  )}
                </section>
              );
            })}
            {usable.length === 0 && (
              <p className="text-sm text-muted-foreground">
                <Link href="/settings/integrations" className="underline">
                  Connect an MCP server
                </Link>{" "}
                to add lookups and actions.
              </p>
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
          {connection?.name} · {SCOPE_SUMMARIES[tool.effect][tool.dataScope]}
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
