"use client";

import { useState } from "react";
import {
  MCP_EVENT_PLACEHOLDERS,
  mcpEventHasConversation,
  type McpAutomation,
  type McpConnection,
  type McpEvent,
} from "@frontlit/api-contract";
import { saveMcpAutomation } from "@/lib/api";
import {
  draftOf,
  inputsOf,
  newDrafts,
  toolFields,
  type InputDraft,
  type Placeholder,
} from "@/lib/mcp-tool-inputs";
import { Banner } from "@/components/workspace/banner";
import { ToolInputRow } from "@/components/workspace/tool-input-row";
import { Button } from "@/components/ui/codelit/button";
import { Label } from "@/components/ui/codelit/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";

export const EVENTS: Record<McpEvent, { label: string; from: string }> = {
  "lead.captured": {
    label: "Someone signs up with their email",
    from: "From the lead",
  },
  "ticket.created": {
    label: "A new conversation starts",
    from: "From the conversation",
  },
  "ticket.escalated": {
    label: "A conversation is handed to your team",
    from: "From the conversation",
  },
  "ticket.closed": {
    label: "A conversation is marked as done",
    from: "From the conversation",
  },
};
const EVENT_NAMES = Object.keys(EVENTS) as McpEvent[];

/** Adds an automation, or changes what an existing one sends. */
export function McpAutomationForm({
  connection,
  automations,
  aiAvailable,
  initial,
  onSaved,
  onCancel,
}: {
  connection: McpConnection;
  /** The server's automations, which can't be added again. */
  automations: McpAutomation[];
  /** Whether the team's AI can write inputs. */
  aiAvailable: boolean;
  initial?: McpAutomation;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const [event, setEvent] = useState<McpEvent | undefined>(initial?.event);
  const [toolName, setToolName] = useState(initial?.toolName);
  const tool = connection.tools.find((item) => item.name === toolName);
  const fields = tool ? toolFields(tool) : [];
  const [drafts, setDrafts] = useState<Record<string, InputDraft>>(() =>
    Object.fromEntries(
      fields.map((field) => [field.name, draftOf(field, initial?.inputs[field.name])]),
    ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = connection.tools.filter(
    (item) =>
      !item.needsReview &&
      !automations.some((row) => row.event === event && row.toolName === item.name),
  );

  async function save() {
    setError(null);
    setSaving(true);
    try {
      if (!event || !toolName) throw new Error("Choose when it runs, and a tool.");
      await saveMcpAutomation(connection.connectionId, {
        event,
        toolName,
        inputs: inputsOf(fields, drafts),
      });
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-6"
      aria-label={initial ? "Change automation" : "New automation"}
      onSubmit={(submitted) => {
        submitted.preventDefault();
        void save();
      }}
    >
      {initial ? (
        <h3 className="text-sm font-medium">
          {EVENTS[initial.event].label}: {tool?.title || initial.toolName}
        </h3>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="automation-event">When this happens</Label>
            <Select
              value={event ?? ""}
              onValueChange={(value) => {
                setEvent(value as McpEvent);
                // Each event has other details, and other tools left.
                setToolName(undefined);
                setDrafts({});
                setError(null);
              }}
            >
              <SelectTrigger id="automation-event">
                <SelectValue placeholder="Choose an event" />
              </SelectTrigger>
              <SelectContent>
                {EVENT_NAMES.map((name) => (
                  <SelectItem key={name} value={name}>
                    {EVENTS[name].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {event && (
            <div className="space-y-1.5">
              <Label htmlFor="automation-tool">Run this tool</Label>
              <Select
                value={toolName ?? ""}
                onValueChange={(name) => {
                  const next = connection.tools.find((item) => item.name === name);
                  setToolName(name);
                  setDrafts(next ? newDrafts(toolFields(next), "fixed") : {});
                  setError(null);
                }}
              >
                <SelectTrigger id="automation-tool">
                  <SelectValue placeholder="Choose a tool" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((item) => (
                    <SelectItem key={item.name} value={item.name}>
                      {item.title || item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </>
      )}

      {event && tool && (
        <>
          {tool.description && (
            <p className="max-h-40 overflow-y-auto text-sm break-words whitespace-pre-line text-muted-foreground">
              {tool.description}
            </p>
          )}
          {fields.length > 0 && (
            <fieldset className="space-y-4">
              <legend className="text-sm font-medium">What to send</legend>
              {fields.map((field) => (
                <ToolInputRow
                  key={field.name}
                  field={field}
                  draft={drafts[field.name] ?? { source: "none", text: "" }}
                  placeholders={MCP_EVENT_PLACEHOLDERS[event] as readonly Placeholder[]}
                  fromLabel={EVENTS[event].from}
                  ai={
                    mcpEventHasConversation(event) &&
                    // Someone may edit one from before the AI was removed.
                    (aiAvailable || drafts[field.name]?.source === "ai")
                      ? "writes"
                      : undefined
                  }
                  onChange={(draft) => {
                    setDrafts({ ...drafts, [field.name]: draft });
                    setError(null);
                  }}
                />
              ))}
            </fieldset>
          )}
          <Banner variant="warning">
            This runs every time, without approval. Anyone can type any name or email
            address on your website, so the details may not be true.
            {fields.some(({ name }) => drafts[name]?.source === "ai") &&
              " Nobody checks what AI writes, and customers can influence it."}
          </Banner>
        </>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2.5">
        <Button type="submit" disabled={saving || !event || !tool}>
          {saving ? "Saving…" : "Save automation"}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
