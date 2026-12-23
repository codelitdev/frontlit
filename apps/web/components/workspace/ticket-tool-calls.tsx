"use client";

import { useId, useState } from "react";
import { ChevronRight, Search, Zap } from "lucide-react";
import { toast } from "sonner";
import type { TicketToolCall } from "@frontlit/api-contract";
import { dismissToolCall, runToolCall, type TicketWithMessages } from "@/lib/api";
import { argsOf, textsOf, toolFields, type ToolField } from "@/lib/mcp-tool-inputs";
import { Badge } from "@/components/ui/codelit/badge";
import { Button } from "@/components/ui/codelit/button";
import { Label } from "@/components/ui/codelit/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";
import { Textarea } from "@/components/ui/codelit/textarea";

const STATUS = {
  waiting: { label: "Waiting for you", variant: "warning" },
  running: { label: "Running", variant: "neutral" },
  succeeded: { label: "Done", variant: "success" },
  failed: { label: "Failed", variant: "warning" },
  unknown: { label: "Check if it worked", variant: "warning" },
  dismissed: { label: "Dismissed", variant: "neutral" },
} as const;

/** What the AI looked up or prepared at one point of a conversation. */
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
    <ul aria-label="Lookups and actions" className="space-y-2">
      {calls.map((call) => (
        <ToolCall key={call.callId} call={call} ticket={ticket} onChange={onChange} />
      ))}
    </ul>
  );
}

function ToolCall({
  call,
  ticket,
  onChange,
}: {
  call: TicketToolCall;
  ticket: TicketWithMessages;
  onChange: (ticket: TicketWithMessages) => void;
}) {
  const isAction = call.effect === "action";
  const canRun =
    ticket.status !== "closed" &&
    ["waiting", "failed", "unknown"].includes(call.status);
  const fields =
    canRun && call.editable ? toolFields({ inputSchema: call.editable }) : [];
  const fixed = Object.entries(call.args).filter(
    ([name]) => !fields.some((field) => field.name === name),
  );
  /** The AI did it without asking. */
  const byAi =
    isAction && !call.decidedBy && !["waiting", "dismissed"].includes(call.status);
  const [texts, setTexts] = useState(() => textsOf(fields, call.args));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Stays open after someone runs it, so they see the result.
  const [open, setOpen] = useState(canRun);
  const { label, variant } = STATUS[call.status];
  const Icon = isAction ? Zap : Search;
  const runLabel =
    call.status !== "waiting" ? "Try again" : isAction ? "Approve" : "Run lookup";

  const decide = async (action: () => Promise<TicketWithMessages>) => {
    setError(null);
    setBusy(true);
    try {
      onChange(await action());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const run = () => {
    let args: Record<string, unknown> | undefined;
    try {
      args = call.editable ? argsOf(fields, texts) : undefined;
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    void decide(() => runToolCall(ticket.ticketId, call.callId, args));
  };

  return (
    <li>
      <details
        className="group rounded-lg border bg-background text-xs"
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 [&::-webkit-details-marker]:hidden">
          <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">
            <span className="text-muted-foreground">
              {isAction ? "Action: " : "Lookup: "}
            </span>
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
          <p className="text-muted-foreground">
            {isAction && call.status === "waiting"
              ? "AI prepared this. Nothing happens until you approve it. Only your team sees it."
              : byAi
                ? "AI did this without approval. Only your team sees the details here."
                : "Only your team sees this."}
          </p>
          {fixed.length > 0 && (
            <dl className="space-y-1">
              {fixed.map(([name, value]) => (
                <div key={name} className="flex gap-2">
                  <dt className="shrink-0 font-mono text-muted-foreground">{name}</dt>
                  <dd className="min-w-0 break-words whitespace-pre-wrap">
                    {typeof value === "string" ? value : JSON.stringify(value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {fields.map((field) => (
            <EditableInput
              key={field.name}
              field={field}
              value={texts[field.name] ?? ""}
              disabled={busy}
              onChange={(text) => {
                setTexts({ ...texts, [field.name]: text });
                setError(null);
              }}
            />
          ))}
          {call.status === "unknown" && (
            <p>
              {isAction
                ? `This may have worked. Check ${call.server} before you try again, or it could happen twice.`
                : "This didn't finish. You can try again."}
            </p>
          )}
          {(call.result ?? call.error) !== null && (
            <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono break-words whitespace-pre-wrap">
              {call.result ?? call.error}
            </pre>
          )}
          {call.decidedBy && (
            <p className="text-muted-foreground">
              {call.status === "dismissed"
                ? "Dismissed by "
                : isAction
                  ? "Approved by "
                  : "Run by "}
              {call.decidedBy}
            </p>
          )}
          {!ticket.requesterVerified && call.status !== "dismissed" && (
            <p>
              FrontLit can&apos;t confirm who is asking. Check before you{" "}
              {isAction && canRun
                ? "change anything for them."
                : "share anything private."}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {canRun && (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                aria-label={`${runLabel}: ${call.tool}`}
                onClick={run}
              >
                {busy ? "Working…" : runLabel}
              </Button>
              {call.status !== "unknown" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={`Dismiss: ${call.tool}`}
                  onClick={() =>
                    void decide(() => dismissToolCall(ticket.ticketId, call.callId))
                  }
                >
                  Dismiss
                </Button>
              )}
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

/** An empty text can't be an option. */
const NOT_SET = "\u0000";
const OPTION_LABELS: Record<string, string> = { true: "Yes", false: "No" };

/** An input the AI wrote, which a teammate can correct first. */
function EditableInput({
  field,
  value,
  disabled,
  onChange,
}: {
  field: ToolField;
  value: string;
  disabled: boolean;
  onChange: (text: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        <span className="font-mono break-all">{field.name}</span>
        {!field.required && " (optional)"}
      </Label>
      {field.description && (
        <p className="line-clamp-2 break-words text-muted-foreground">
          {field.description}
        </p>
      )}
      {field.options ? (
        <Select
          value={value || (field.required ? "" : NOT_SET)}
          disabled={disabled}
          onValueChange={(next) => onChange(next === NOT_SET ? "" : next)}
        >
          <SelectTrigger id={id} className="text-xs">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {!field.required && <SelectItem value={NOT_SET}>Leave out</SelectItem>}
            {field.options.filter(Boolean).map((option) => (
              <SelectItem key={option} value={option}>
                {OPTION_LABELS[option] ?? option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Textarea
          id={id}
          rows={Math.min(
            8,
            Math.max(1, Math.ceil(value.length / 60), value.split("\n").length),
          )}
          className="min-h-0 text-xs"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
