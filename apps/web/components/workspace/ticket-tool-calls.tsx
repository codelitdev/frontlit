"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { toast } from "sonner";
import type { TicketToolCall } from "@frontlit/api-contract";
import { dismissToolCall, runToolCall, type TicketWithMessages } from "@/lib/api";
import { Badge } from "@/components/ui/codelit/badge";
import { Button } from "@/components/ui/codelit/button";

const STATUS = {
  waiting: { label: "Waiting for you", variant: "warning" },
  succeeded: { label: "Done", variant: "success" },
  failed: { label: "Failed", variant: "warning" },
  dismissed: { label: "Dismissed", variant: "neutral" },
} as const;

/** What the AI looked up for a conversation, or suggests looking up. */
export function TicketToolCalls({
  ticket,
  onChange,
}: {
  ticket: TicketWithMessages;
  onChange: (ticket: TicketWithMessages) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const calls = ticket.toolCalls ?? [];
  if (calls.length === 0) return null;

  const decide = async (callId: string, action: typeof runToolCall) => {
    setBusy(callId);
    try {
      onChange(await action(ticket.ticketId, callId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-labelledby="lookups"
      className="mt-6 rounded-xl border bg-background px-4 py-3 text-sm"
    >
      <h2 id="lookups" className="flex items-center gap-2 text-xs font-medium">
        <Search aria-hidden className="size-3.5" />
        Lookups
        <span className="font-normal text-muted-foreground">
          Only your team sees these
        </span>
      </h2>
      <ul className="mt-2 divide-y">
        {calls.map((call) => (
          <Lookup
            key={call.callId}
            call={call}
            unverified={!ticket.requesterVerified}
            busy={busy !== null}
            running={busy === call.callId}
            canRun={ticket.status !== "closed"}
            onRun={() => void decide(call.callId, runToolCall)}
            onDismiss={() => void decide(call.callId, dismissToolCall)}
          />
        ))}
      </ul>
    </section>
  );
}

function Lookup({
  call,
  unverified,
  busy,
  running,
  canRun,
  onRun,
  onDismiss,
}: {
  call: TicketToolCall;
  unverified: boolean;
  busy: boolean;
  running: boolean;
  canRun: boolean;
  onRun: () => void;
  onDismiss: () => void;
}) {
  const { label, variant } = STATUS[call.status];
  const open = call.status === "waiting" || call.status === "failed";
  return (
    <li className="space-y-2.5 py-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <h3 className="font-medium break-words">{call.tool}</h3>
        <span className="text-muted-foreground">{call.server}</span>
        <Badge variant={variant}>{label}</Badge>
      </div>
      {Object.keys(call.args).length > 0 && (
        <dl className="space-y-1 text-xs">
          {Object.entries(call.args).map(([name, value]) => (
            <div key={name} className="flex gap-2">
              <dt className="shrink-0 font-mono text-muted-foreground">{name}</dt>
              <dd className="min-w-0 break-words whitespace-pre-wrap">
                {typeof value === "string" ? value : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {(call.result ?? call.error) !== null && (
        <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs break-words whitespace-pre-wrap">
          {call.result ?? call.error}
        </pre>
      )}
      {unverified && (open || call.status === "succeeded") && (
        <p className="text-xs">
          FrontLit can&apos;t confirm who is asking. Check before you share anything
          private.
        </p>
      )}
      {open && canRun && (
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy}
            aria-label={`${call.status === "failed" ? "Try again" : "Run lookup"}: ${call.tool}`}
            onClick={onRun}
          >
            {running
              ? "Working…"
              : call.status === "failed"
                ? "Try again"
                : "Run lookup"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={`Dismiss: ${call.tool}`}
            onClick={onDismiss}
          >
            Dismiss
          </Button>
        </div>
      )}
    </li>
  );
}
