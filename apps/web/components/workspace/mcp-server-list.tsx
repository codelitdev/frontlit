"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Server } from "lucide-react";
import type { McpConnection } from "@frontlit/api-contract";
import { listMcpConnections } from "@/lib/api";
import { Loading } from "@/components/workspace/loading";
import { SettingRow } from "@/components/workspace/setting-row";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";

export const MCP_STATUS_LABELS: Record<McpConnection["status"], string> = {
  pending: "Not signed in",
  connected: "Connected",
  needs_reconnect: "Needs reconnecting",
};

function summary({ tools, status }: McpConnection): string {
  if (status === "pending") return "Sign in to finish connecting.";
  const changed = tools.filter((tool) => tool.needsReview).length;
  const total = `${tools.length} ${tools.length === 1 ? "tool" : "tools"}`;
  return changed ? `${total}, ${changed} to review` : total;
}

/** The MCP servers this workspace connected. */
export function McpServerList({ canWrite }: { canWrite: boolean }) {
  const [connections, setConnections] = useState<McpConnection[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listMcpConnections()
      .then(({ items }) => setConnections(items))
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to load MCP servers."),
      );
  }, []);

  return (
    <section className="space-y-3" aria-labelledby="mcp-servers">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="mcp-servers" className="text-base font-semibold">
            MCP servers
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect the systems your team uses, such as a CRM or an issue tracker.
          </p>
        </div>
        {canWrite && (
          <Button asChild variant="outline">
            <Link href="/settings/integrations/mcp/new">Connect an MCP server</Link>
          </Button>
        )}
      </div>
      <Card className="divide-y overflow-clip">
        {error ? (
          <CardContent>
            <p role="alert" className="text-sm">
              {error}
            </p>
          </CardContent>
        ) : !connections ? (
          <CardContent>
            <Loading />
          </CardContent>
        ) : connections.length === 0 ? (
          <CardContent>
            <p className="text-sm text-muted-foreground">No MCP servers connected.</p>
          </CardContent>
        ) : (
          connections.map((connection) => (
            <SettingRow
              key={connection.connectionId}
              icon={<Server />}
              title={connection.name}
              badge={MCP_STATUS_LABELS[connection.status]}
              description={summary(connection)}
            >
              <Button asChild variant="outline">
                <Link
                  href={`/settings/integrations/mcp/${connection.connectionId}`}
                  aria-label={`${canWrite ? "Manage" : "View"} ${connection.name}`}
                >
                  {canWrite ? "Manage" : "View"}
                </Link>
              </Button>
            </SettingRow>
          ))
        )}
      </Card>
    </section>
  );
}
