"use client";

import { use, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { McpConnection, McpTool } from "@frontlit/api-contract";
import { toast } from "sonner";
import {
  authorizeMcpConnection,
  listMcpConnections,
  refreshMcpTools,
  removeMcpConnection,
  updateMcpConnection,
} from "@/lib/api";
import { Banner } from "@/components/workspace/banner";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { DeleteConfirm } from "@/components/workspace/delete-confirm";
import { Loading } from "@/components/workspace/loading";
import {
  EMPTY_MCP_HEADER,
  McpHeaderFields,
} from "@/components/workspace/mcp-header-fields";
import { McpAutomationsCard } from "@/components/workspace/mcp-automations-card";
import { MCP_STATUS_LABELS } from "@/components/workspace/mcp-server-list";
import { PageHeader } from "@/components/workspace/page-header";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { useWorkspaceAccess } from "@/components/workspace/workspace-access";
import { ServerText } from "@/components/workspace/server-text";
import { Badge } from "@/components/ui/codelit/badge";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";

const STATUS_VARIANTS = {
  pending: "neutral",
  connected: "success",
  needs_reconnect: "warning",
} as const;

export default function McpConnectionPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const router = useRouter();
  const { currentTeam } = useWorkspaceAccess();
  const [connection, setConnection] = useState<McpConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useSetBreadcrumb([
    { label: "Settings" },
    { label: "Integrations", href: "/settings/integrations" },
    { label: connection?.name ?? "MCP server" },
  ]);

  const load = useCallback(async () => {
    const { items } = await listMcpConnections();
    const found = items.find((item) => item.connectionId === connectionId);
    if (!found) throw new Error("This MCP server isn't connected to this workspace.");
    setConnection(found);
  }, [connectionId]);
  useEffect(() => {
    load().catch((e) =>
      setError(e instanceof Error ? e.message : "Unable to load this server."),
    );
  }, [load, currentTeam?.teamId]);

  if (error || !connection)
    return (
      <ScrollablePage>
        {error ? (
          <div className="mx-auto w-full max-w-2xl space-y-4 p-6">
            <p role="alert">{error}</p>
            <Button asChild variant="outline">
              <Link href="/settings/integrations">All integrations</Link>
            </Button>
          </div>
        ) : (
          <Loading />
        )}
      </ScrollablePage>
    );

  const canWrite = Boolean(
    currentTeam?.isOwner ||
      currentTeam?.effectivePermissions.includes("integrations:write"),
  );

  /** Runs a change and says whether it worked. */
  async function run(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const update = (body: Parameters<typeof updateMcpConnection>[1], done: string) =>
    run(async () => {
      setConnection(await updateMcpConnection(connectionId, body));
      toast.success(done);
    });
  const signIn = () =>
    run(async () =>
      window.location.assign((await authorizeMcpConnection(connectionId)).url),
    );
  const refresh = () =>
    run(async () => {
      try {
        setConnection(await refreshMcpTools(connectionId));
        toast.success("The tool list is up to date.");
      } catch (e) {
        // The failure may have changed the connection's status.
        await load().catch(() => {});
        throw e;
      }
    });
  const disconnect = () =>
    run(async () => {
      await removeMcpConnection(connectionId);
      router.push("/settings/integrations");
    });

  return (
    <ScrollablePage>
      <div className="mx-auto w-full max-w-2xl space-y-6 p-6">
        <PageHeader
          title={connection.name}
          description="An MCP server connected to this workspace."
          action={
            <Badge variant={STATUS_VARIANTS[connection.status]} dot>
              {MCP_STATUS_LABELS[connection.status]}
            </Badge>
          }
        />

        <Card>
          <CardContent className="space-y-5">
            <h2 className="text-base font-semibold">Connection</h2>
            {connection.status === "pending" && (
              <Banner variant="warning">
                Nobody has signed in to this server yet, so it isn&apos;t connected.
              </Banner>
            )}
            {connection.status === "needs_reconnect" ? (
              <Banner variant="warning">
                This server stopped accepting FrontLit&apos;s{" "}
                {connection.authType === "header"
                  ? "API key. Replace the key to reconnect."
                  : "sign-in. Sign in again to reconnect."}
              </Banner>
            ) : (
              connection.lastError && (
                <Banner variant="warning">{connection.lastError}</Banner>
              )
            )}
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Address</dt>
                <dd className="break-all">{connection.url}</dd>
              </div>
              {connection.connectedBy && connection.status !== "pending" && (
                <div>
                  <dt className="text-muted-foreground">Connected by</dt>
                  <dd>{connection.connectedBy}</dd>
                </div>
              )}
            </dl>
            {canWrite && (
              <>
                <RenameForm
                  key={connection.name}
                  name={connection.name}
                  busy={busy}
                  onSave={(name) => update({ name }, "Name saved.")}
                />
                {connection.authType === "header" && (
                  <ReplaceKeyForm
                    busy={busy}
                    onSave={(header) => update({ header }, "API key replaced.")}
                  />
                )}
                <div className="flex flex-wrap gap-2.5 border-t pt-5">
                  {connection.authType === "oauth" && (
                    <Button
                      type="button"
                      variant={
                        connection.status === "connected" ? "outline" : "primary"
                      }
                      disabled={busy}
                      onClick={() => void signIn()}
                    >
                      {connection.status === "pending" ? "Sign in" : "Sign in again"}
                    </Button>
                  )}
                  <DeleteConfirm
                    title={`Disconnect ${connection.name}?`}
                    description="FrontLit deletes its sign-in details, its automations and their runs, and can no longer use this server. Nothing changes on the server itself."
                    confirmLabel="Disconnect"
                    onConfirm={async () => {
                      await disconnect();
                    }}
                    trigger={
                      <Button type="button" variant="outline" disabled={busy}>
                        Disconnect
                      </Button>
                    }
                  />
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {connection.status !== "pending" && (
          <McpAutomationsCard connection={connection} canWrite={canWrite} />
        )}

        {connection.status !== "pending" && (
          <Card>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold">Tools</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    What this server lets FrontLit do. Nothing uses them until you add
                    an automation above, or add them as lookups or actions to a{" "}
                    <Link href="/settings/channels" className="underline">
                      channel
                    </Link>
                    .
                  </p>
                </div>
                {canWrite && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void refresh()}
                  >
                    Check for changes
                  </Button>
                )}
              </div>
              {connection.tools.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  This server offers no tools.
                </p>
              ) : (
                <ul className="divide-y border-t">
                  {connection.tools.map((tool) => (
                    <ToolRow
                      key={tool.name}
                      tool={tool}
                      busy={busy}
                      onReviewed={
                        canWrite
                          ? () =>
                              void update(
                                {
                                  reviewedTools: [{ name: tool.name, hash: tool.hash }],
                                },
                                "Marked as reviewed.",
                              )
                          : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </ScrollablePage>
  );
}

function ToolRow({
  tool,
  busy,
  onReviewed,
}: {
  tool: McpTool;
  busy: boolean;
  onReviewed?: () => void;
}) {
  return (
    <li className="space-y-2 py-4 last:pb-0">
      <div className="flex flex-wrap items-center gap-2.5">
        <h3 className="text-sm font-medium break-all">{tool.title || tool.name}</h3>
        {tool.readOnlyHint && <Badge variant="neutral">Read-only</Badge>}
        {tool.needsReview && <Badge variant="warning">Changed</Badge>}
      </div>
      {tool.needsReview ? (
        // Someone has to read what changed.
        <p className="text-sm whitespace-pre-line break-words text-muted-foreground">
          {tool.description}
        </p>
      ) : (
        <ServerText about={tool.title || tool.name} text={tool.description} />
      )}
      <details className="text-sm">
        <summary className="w-fit cursor-pointer text-muted-foreground">
          Technical details
        </summary>
        <p className="mt-2 font-mono text-xs break-all">{tool.name}</p>
        <pre className="mt-2 max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs">
          {JSON.stringify(tool.inputSchema, null, 2)}
        </pre>
      </details>
      {tool.needsReview && (
        <div className="space-y-2.5">
          <p className="text-sm">
            The server changed this tool, so it&apos;s paused. Check that it still does
            what you expect.
          </p>
          {onReviewed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onReviewed}
            >
              Mark as reviewed
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function RenameForm({
  name,
  busy,
  onSave,
}: {
  name: string;
  busy: boolean;
  onSave: (name: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(name);
  const unchanged = !value.trim() || value.trim() === name;
  return (
    <form
      className="space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(value);
      }}
    >
      <Label htmlFor="mcp-name">Name</Label>
      <div className="flex gap-2">
        <Input
          id="mcp-name"
          required
          maxLength={60}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy || unchanged}>
          Save name
        </Button>
      </div>
    </form>
  );
}

function ReplaceKeyForm({
  busy,
  onSave,
}: {
  busy: boolean;
  onSave: (header: { name: string; value: string }) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [header, setHeader] = useState(EMPTY_MCP_HEADER);

  function close() {
    setHeader(EMPTY_MCP_HEADER);
    setOpen(false);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onSave(header)) close();
  }

  if (!open)
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Replace API key
      </Button>
    );
  return (
    <form className="space-y-4 rounded-md border p-4" onSubmit={submit}>
      <McpHeaderFields header={header} onChange={setHeader} />
      <div className="flex gap-2.5">
        <Button type="submit" disabled={busy}>
          {busy ? "Checking…" : "Replace key"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
