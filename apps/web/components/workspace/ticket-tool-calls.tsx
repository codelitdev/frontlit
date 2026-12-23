"use client";

import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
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

/** What the AI looked up at one point of a conversation, or suggests looking up. */
export function TicketToolCalls({
  ticket,
  calls,
  onChange,
}: {
  ticket: TicketWithMessages;
  calls: TicketToolCall[];
  onChange: (ticket: TicketWithMessages) => void;
}) {
  if (calls.length === 0) return null;
  return (
    <ul aria-label="Lookups" className="space-y-2">
      {calls.map((call) => (
        <Lookup key={call.callId} call={call} ticket={ticket} onChange={onChange} />
      ))}
    </ul>
  );
}

function Lookup({
  call,
  ticket,
  onChange,
}: {
  call: TicketToolCall;
  ticket: TicketWithMessages;
  onChange: (ticket: TicketWithMessages) => void;
}) {
  const [busy, setBusy] = useState(false);
  const undecided = call.status === "waiting" || call.status === "failed";
  // Stays open after someone runs it, so they see the result.
  const [open, setOpen] = useState(undecided);
  const { label, variant } = STATUS[call.status];

  const decide = async (action: typeof runToolCall) => {
    setBusy(true);
    try {
      onChange(await action(ticket.ticketId, call.callId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li>
      <details
        className="group rounded-lg border bg-background text-xs"
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 [&::-webkit-details-marker]:hidden">
          <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">
            <span className="text-muted-foreground">Lookup: </span>
            <span className="font-medium">{call.tool}</span>
            <span className="text-muted-foreground"> · {call.server}</span>
          </span>
          <Badge variant={variant}>{label}</Badge>
          <ChevronRight
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
          />
        </summary>
        <div className="space-y-2.5 border-t px-3 py-3">
          <p className="text-muted-foreground">Only your team sees this.</p>
          {Object.keys(call.args).length > 0 && (
            <dl className="space-y-1">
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
            <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono break-words whitespace-pre-wrap">
              {call.result ?? call.error}
            </pre>
          )}
          {!ticket.requesterVerified && call.status !== "dismissed" && (
            <p>
              FrontLit can&apos;t confirm who is asking. Check before you share anything
              private.
            </p>
          )}
          {undecided && ticket.status !== "closed" && (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                aria-label={`${call.status === "failed" ? "Try again" : "Run lookup"}: ${call.tool}`}
                onClick={() => void decide(runToolCall)}
              >
                {busy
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
                onClick={() => void decide(dismissToolCall)}
              >
                Dismiss
              </Button>
            </div>
          )}
        </div>
      </details>
    </li>
  );
}
