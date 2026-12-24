"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import type {
  McpAutomation,
  McpAutomationRun,
  McpConnection,
  McpRunStatus,
} from "@frontlit/api-contract";
import {
  listMcpAutomationRuns,
  listMcpAutomations,
  removeMcpAutomation,
  retryMcpAutomationRun,
} from "@/lib/api";
import { DeleteConfirm } from "@/components/workspace/delete-confirm";
import { EVENTS, McpAutomationForm } from "@/components/workspace/mcp-automation-form";
import { Badge } from "@/components/ui/codelit/badge";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";

const STATUS: Record<
  McpRunStatus,
  { label: string; variant: "neutral" | "success" | "warning" }
> = {
  pending: { label: "Waiting", variant: "neutral" },
  running: { label: "Running", variant: "neutral" },
  succeeded: { label: "Done", variant: "success" },
  failed: { label: "Failed", variant: "warning" },
  unknown: { label: "Check if it worked", variant: "warning" },
};

const when = (date: string | null) => (date ? new Date(date).toLocaleString() : "");
const message = (error: unknown) =>
  error instanceof Error ? error.message : "That didn't work. Try again.";

/** What runs a server's tools by itself, and what came of it. */
export function McpAutomationsCard({
  connection,
  canWrite,
}: {
  connection: McpConnection;
  canWrite: boolean;
}) {
  const { connectionId } = connection;
  const [automations, setAutomations] = useState<McpAutomation[] | null>(null);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [runs, setRuns] = useState<McpAutomationRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** The automation being changed, or "new". */
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [saved, latest] = await Promise.all([
      listMcpAutomations(connectionId),
      // They hold customers' details, so not everyone may see them.
      canWrite ? listMcpAutomationRuns(connectionId) : { items: [] },
    ]);
    setAutomations(saved.items);
    setAiAvailable(saved.aiAvailable);
    setRuns(latest.items);
  }, [connectionId, canWrite]);
  useEffect(() => {
    load().catch((e) => setError(message(e)));
  }, [load]);

  const act = async (action: () => Promise<void>, done?: string) => {
    try {
      await action();
      await load();
      if (done) toast.success(done);
    } catch (e) {
      toast.error(message(e));
    }
  };
  const titleOf = (toolName: string) =>
    connection.tools.find(({ name }) => name === toolName)?.title || toolName;
  const form = {
    connection,
    automations: automations ?? [],
    aiAvailable,
    onSaved: async () => {
      setEditing(null);
      toast.success("Automation saved.");
      await load();
    },
    onCancel: () => setEditing(null),
  };

  return (
    <Card>
      <CardContent className="space-y-5">
        <div>
          <h2 className="text-base font-semibold">Automations</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Run one of this server&apos;s tools every time something happens, such as
            saving each new lead or logging each finished conversation.
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-sm">
            {error}
          </p>
        ) : !automations ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {automations.length > 0 && (
              <ul className="divide-y border-y">
                {automations.map((automation) => {
                  const { automationId, event, toolName, lastRun } = automation;
                  const name = titleOf(toolName);
                  const label = `${EVENTS[event].label}: ${name}`;
                  if (editing === automationId)
                    return (
                      <li key={automationId} className="py-4">
                        <McpAutomationForm {...form} initial={automation} />
                      </li>
                    );
                  const offered = connection.tools.find(
                    (tool) => tool.name === toolName,
                  );
                  return (
                    <li
                      key={automationId}
                      className="flex flex-wrap items-start justify-between gap-4 py-4"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="text-sm font-medium">{EVENTS[event].label}</h3>
                        <p className="text-sm break-words text-muted-foreground">
                          Runs {name}.
                        </p>
                        {(!offered || offered.needsReview) && (
                          <p className="text-sm">
                            {offered
                              ? "The server changed this tool. Review it below, and it runs again."
                              : "The server doesn't offer this tool any more."}
                          </p>
                        )}
                        {lastRun && (
                          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            Last run {when(lastRun.createdAt)}
                            <Badge variant={STATUS[lastRun.status].variant}>
                              {STATUS[lastRun.status].label}
                            </Badge>
                          </p>
                        )}
                      </div>
                      {canWrite && (
                        <div className="flex gap-2">
                          {offered && !offered.needsReview && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              aria-label={`Edit ${label}`}
                              onClick={() => setEditing(automationId)}
                            >
                              Edit
                            </Button>
                          )}
                          <DeleteConfirm
                            title="Remove this automation?"
                            description={`${name} no longer runs for this event. Runs that are still waiting are stopped.`}
                            confirmLabel="Remove"
                            onConfirm={() =>
                              act(() => removeMcpAutomation(connectionId, automationId))
                            }
                            trigger={
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label={`Remove ${label}`}
                              >
                                Remove
                              </Button>
                            }
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {editing === "new" ? (
              <McpAutomationForm {...form} />
            ) : canWrite && connection.status === "connected" ? (
              <Button type="button" variant="outline" onClick={() => setEditing("new")}>
                Add an automation
              </Button>
            ) : (
              automations.length === 0 && (
                <p className="text-sm text-muted-foreground">No automations yet.</p>
              )
            )}
            {canWrite && (automations.length > 0 || runs.length > 0) && (
              <section aria-label="Recent runs" className="space-y-3 border-t pt-5">
                <div className="flex items-center justify-between gap-4">
                  <h3 className="text-sm font-medium">Recent runs</h3>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void act(async () => {})}
                  >
                    Refresh
                  </Button>
                </div>
                {runs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nothing has run yet. Each run appears here for 30 days.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {runs.map((run) => (
                      <Run
                        key={run.runId}
                        run={run}
                        name={titleOf(run.toolName)}
                        onRetry={() =>
                          act(
                            () => retryMcpAutomationRun(connectionId, run.runId),
                            "It runs again in a few seconds.",
                          )
                        }
                      />
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Run({
  run,
  name,
  onRetry,
}: {
  run: McpAutomationRun;
  name: string;
  onRetry: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const { label, variant } = STATUS[run.status];
  const args = Object.entries(run.args);
  return (
    <li>
      <details className="group rounded-lg border text-xs">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{name}</span>
            <span className="block truncate text-muted-foreground">
              {EVENTS[run.event].label} · {when(run.createdAt)}
            </span>
          </span>
          <Badge variant={variant}>{label}</Badge>
          <ChevronRight
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
          />
        </summary>
        <div className="space-y-2.5 border-t px-3 py-3">
          {args.length > 0 && (
            <dl className="space-y-1">
              {args.map(([input, value]) => (
                <div key={input} className="flex gap-2">
                  <dt className="shrink-0 font-mono text-muted-foreground">{input}</dt>
                  <dd className="min-w-0 break-words whitespace-pre-wrap">
                    {typeof value === "string" ? value : JSON.stringify(value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {run.status === "unknown" && (
            <p>
              This may have worked. Check the other system before you try again, or it
              could happen twice.
            </p>
          )}
          {run.status === "pending" && run.attempts > 0 && (
            <p>It didn&apos;t work yet. Next try: {when(run.nextAttemptAt)}.</p>
          )}
          {(run.result ?? run.error) !== null && (
            <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono break-words whitespace-pre-wrap">
              {run.result ?? run.error}
            </pre>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {/* One that was never sent lacks a detail, so it would fail again. */}
            {(run.status === "failed" || run.status === "unknown") &&
              run.attempts > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={`Try again: ${name}`}
                  onClick={async () => {
                    setBusy(true);
                    await onRetry();
                    setBusy(false);
                  }}
                >
                  Try again
                </Button>
              )}
            {run.ticketId && (
              <Link href={`/?ticket=${run.ticketId}`} className="underline">
                Open the conversation
              </Link>
            )}
          </div>
        </div>
      </details>
    </li>
  );
}
