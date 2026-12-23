"use client";

import { useState } from "react";
import type {
  ChannelTool,
  ChannelToolTest,
  McpConnection,
  McpDataScope,
  McpPlaceholder,
  McpToolEffect,
  SaveChannelToolBody,
} from "@frontlit/api-contract";
import { saveChannelTool, testChannelTool } from "@/lib/api";
import {
  PLACEHOLDERS,
  PLACEHOLDER_LABELS,
  argsOf,
  draftOf,
  inputsOf,
  newDrafts,
  toolFields,
  usedPlaceholders,
  type InputDraft,
  type InputSource,
  type ToolField,
} from "@/lib/mcp-tool-inputs";
import { Banner } from "@/components/workspace/banner";
import { Button } from "@/components/ui/codelit/button";
import { Checkbox } from "@/components/ui/codelit/checkbox";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/codelit/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";
import { Textarea } from "@/components/ui/codelit/textarea";

type Scope = { value: McpDataScope; label: string; help: string };

const LOOKUP_SCOPES: Scope[] = [
  {
    value: "public",
    label: "Information anyone may see",
    help: "Such as opening hours or service status. AI runs it for everyone and may share anything it returns, so check that it can't return private records or files.",
  },
  {
    value: "requester",
    label: "The customer's own data",
    help: "Such as their plan or orders. AI runs it only in chats inside your product, where your app says who the customer is, and may share anything it returns with them. Everywhere else a teammate runs it.",
  },
  {
    value: "internal",
    label: "Internal data",
    help: "Such as other customers or staff notes. AI suggests the lookup, and a teammate runs it and writes the reply.",
  },
];

const ACTION_SCOPES: Scope[] = [
  {
    value: "internal",
    label: "Always (recommended)",
    help: "AI fills in the inputs, and nothing happens until a teammate approves it in the inbox. They can change what AI wrote.",
  },
  {
    value: "requester",
    label: "Not for customers signed in to your product",
    help: "AI does it right away in chats inside your product, where your app says who the customer is. Everywhere else a teammate approves it.",
  },
  {
    value: "public",
    label: "Never",
    help: "AI does it right away for anyone who writes to you, with whatever details they typed. Choose this only if an unwanted or made-up one does no harm.",
  },
];

const COPY = {
  lookup: {
    scopes: LOOKUP_SCOPES,
    scopeQuestion: "What does it return?",
    noun: "lookup",
    whenPlaceholder: "When someone asks which products or brochures we have",
    whenHelp:
      "Say which questions it answers, in the words your customers use. Without this, AI has only the tool's own description to go by.",
  },
  action: {
    scopes: ACTION_SCOPES,
    scopeQuestion: "Does a teammate approve it first?",
    noun: "action",
    whenPlaceholder: "When someone reports a bug that the docs don't explain",
    whenHelp:
      "Say what a customer asks for or describes when this is the right step. Without this, AI has only the tool's own description to go by.",
  },
} satisfies Record<McpToolEffect, object>;

const message = (error: unknown) =>
  error instanceof Error ? error.message : "That didn't work. Try again.";

export function ChannelToolForm({
  effect,
  channelConnectionId,
  connections,
  initial,
  attached,
  onSaved,
  onCancel,
}: {
  effect: McpToolEffect;
  channelConnectionId: string;
  /** The servers that can be used now. */
  connections: McpConnection[];
  initial?: ChannelTool;
  /** The channel's tools, which can't be added again. */
  attached: ChannelTool[];
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const [mcpConnectionId, setMcpConnectionId] = useState(initial?.mcpConnectionId);
  const [toolName, setToolName] = useState(initial?.toolName);
  const copy = COPY[effect];
  const isLookup = effect === "lookup";
  // A lookup's scope has no safe guess. An action's does: ask a teammate.
  const defaultScope: McpDataScope | undefined = isLookup ? undefined : "internal";
  const [dataScope, setDataScope] = useState(initial?.dataScope ?? defaultScope);
  const [whenToUse, setWhenToUse] = useState(initial?.whenToUse ?? "");
  const [onlyLooksUp, setOnlyLooksUp] = useState(Boolean(initial));
  const tool = connections
    .find((item) => item.connectionId === mcpConnectionId)
    ?.tools.find((item) => item.name === toolName);
  const fields = tool ? toolFields(tool) : [];
  const [drafts, setDrafts] = useState<Record<string, InputDraft>>(() =>
    Object.fromEntries(
      fields.map((field) => [field.name, draftOf(field, initial?.inputs[field.name])]),
    ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAttached = (connectionId: string, name: string) =>
    attached.some(
      (item) => item.mcpConnectionId === connectionId && item.toolName === name,
    );
  const choices = connections
    .map((connection) => ({
      connection,
      tools: connection.tools.filter(
        (item) => !item.needsReview && !isAttached(connection.connectionId, item.name),
      ),
    }))
    .filter(({ tools }) => tools.length > 0);

  /** Throws a message for the person when something is missing. */
  function settings(): SaveChannelToolBody {
    if (!mcpConnectionId || !toolName) throw new Error("Choose a tool.");
    if (!dataScope) throw new Error("Choose what the tool returns.");
    if (isLookup && !onlyLooksUp)
      throw new Error("Confirm that this tool only looks things up.");
    return {
      mcpConnectionId,
      toolName,
      effect,
      dataScope,
      inputs: inputsOf(fields, drafts),
      whenToUse,
    };
  }

  async function save() {
    setError(null);
    setSaving(true);
    try {
      await saveChannelTool(channelConnectionId, settings());
      await onSaved();
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-6"
      aria-label={`${initial ? "Change" : "New"} ${copy.noun}`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {initial ? (
        <h3 className="text-sm font-medium">{tool?.title || toolName}</h3>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="lookup-tool">Tool</Label>
          {choices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This channel already uses every tool your servers offer.
            </p>
          ) : (
            <Select
              value={tool ? JSON.stringify([mcpConnectionId, toolName]) : ""}
              onValueChange={(value) => {
                const [connectionId, name] = JSON.parse(value) as [string, string];
                const next = connections
                  .find((item) => item.connectionId === connectionId)
                  ?.tools.find((item) => item.name === name);
                setMcpConnectionId(connectionId);
                setToolName(name);
                setDrafts(next ? newDrafts(toolFields(next)) : {});
                setDataScope(defaultScope);
                setWhenToUse("");
                setOnlyLooksUp(false);
                setError(null);
              }}
            >
              <SelectTrigger id="lookup-tool">
                <SelectValue placeholder="Choose a tool" />
              </SelectTrigger>
              <SelectContent>
                {choices.map(({ connection, tools }) => (
                  <SelectGroup key={connection.connectionId}>
                    <SelectLabel>{connection.name}</SelectLabel>
                    {tools.map((item) => (
                      <SelectItem
                        key={item.name}
                        value={JSON.stringify([connection.connectionId, item.name])}
                      >
                        {item.title || item.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}

      {tool && (
        <>
          {tool.description && (
            <p className="max-h-40 overflow-y-auto text-sm break-words whitespace-pre-line text-muted-foreground">
              {tool.description}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="lookup-when">When should AI use this? (optional)</Label>
            <Textarea
              id="lookup-when"
              rows={2}
              maxLength={500}
              value={whenToUse}
              placeholder={copy.whenPlaceholder}
              aria-describedby="lookup-when-help"
              onChange={(event) => setWhenToUse(event.target.value)}
            />
            <p id="lookup-when-help" className="text-xs text-muted-foreground">
              {copy.whenHelp}
            </p>
          </div>

          <div className="space-y-2.5">
            <p id="lookup-scope" className="text-sm font-medium">
              {copy.scopeQuestion}
            </p>
            <RadioGroup
              aria-labelledby="lookup-scope"
              value={dataScope ?? ""}
              onValueChange={(value) => {
                setDataScope(value as McpDataScope);
                setError(null);
              }}
            >
              {copy.scopes.map(({ value, label, help }) => (
                <div key={value} className="flex items-start gap-2">
                  <RadioGroupItem
                    id={`lookup-scope-${value}`}
                    value={value}
                    aria-describedby={`lookup-scope-${value}-help`}
                    className="mt-0.5"
                  />
                  <div>
                    <Label htmlFor={`lookup-scope-${value}`}>{label}</Label>
                    <p
                      id={`lookup-scope-${value}-help`}
                      className="mt-1 text-xs text-muted-foreground"
                    >
                      {help}
                    </p>
                  </div>
                </div>
              ))}
            </RadioGroup>
            {!isLookup && dataScope !== "internal" && (
              <Banner variant="warning">
                AI can misunderstand people, and an action can&apos;t be undone here.
                Once a conversation has a file, a teammate approves every action.
              </Banner>
            )}
          </div>

          {fields.length > 0 && (
            <fieldset className="space-y-4">
              <legend className="text-sm font-medium">Inputs</legend>
              <p className="text-xs text-muted-foreground">
                {dataScope === "requester"
                  ? `Take the input that says whose data to ${isLookup ? "return" : "change"} from the customer's details, not from AI. AI and the customer can't change it.`
                  : "AI and the customer can't change an input unless you leave it to AI."}
              </p>
              {fields.map((field) => (
                <InputRow
                  key={field.name}
                  field={field}
                  draft={drafts[field.name] ?? { source: "none", text: "" }}
                  onChange={(draft) => {
                    setDrafts({ ...drafts, [field.name]: draft });
                    setError(null);
                  }}
                />
              ))}
            </fieldset>
          )}

          {isLookup ? (
            <>
              <div className="space-y-2.5">
                <Label className="flex items-start gap-2 font-normal">
                  <Checkbox
                    checked={onlyLooksUp}
                    onCheckedChange={(next) => setOnlyLooksUp(next === true)}
                  />
                  This tool only looks things up. It doesn&apos;t change anything.
                </Label>
                {!tool.readOnlyHint && (
                  <Banner variant="warning">
                    The server doesn&apos;t say that this tool is read-only. Check its
                    description first: AI may run it many times.
                  </Banner>
                )}
              </div>

              <TestPanel
                key={tool.hash}
                fields={fields}
                drafts={drafts}
                disabled={!onlyLooksUp}
                run={(args, sample) =>
                  testChannelTool(channelConnectionId, { ...settings(), args, sample })
                }
              />
            </>
          ) : (
            tool.readOnlyHint && (
              <p className="text-sm">
                The server says that this tool only looks things up, so it may work
                better as a lookup.
              </p>
            )
          )}
        </>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2.5">
        <Button type="submit" disabled={saving || !tool || (isLookup && !onlyLooksUp)}>
          {saving ? "Saving…" : `Save ${copy.noun}`}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function InputRow({
  field,
  draft,
  onChange,
}: {
  field: ToolField;
  draft: InputDraft;
  onChange: (draft: InputDraft) => void;
}) {
  const id = `lookup-input-${field.name}`;
  const value = {
    id: `${id}-value`,
    "aria-label": `Value for ${field.name}`,
    value: draft.text,
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="font-mono text-xs break-all">
        {field.name}
      </Label>
      {field.description && (
        <p className="text-xs break-words text-muted-foreground">{field.description}</p>
      )}
      <Select
        value={draft.source}
        onValueChange={(source) =>
          onChange({ source: source as InputSource, text: draft.text })
        }
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ai">AI decides</SelectItem>
          <SelectItem value="fixed">Always the same value</SelectItem>
          {!field.required && <SelectItem value="none">Leave out</SelectItem>}
          <SelectGroup>
            <SelectLabel>From the conversation</SelectLabel>
            {PLACEHOLDERS.map((name) => (
              <SelectItem key={name} value={name}>
                {PLACEHOLDER_LABELS[name]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {draft.source === "fixed" &&
        (field.isLong ? (
          <>
            <Textarea
              {...value}
              rows={5}
              className="font-mono text-xs"
              aria-describedby={`${id}-help`}
              onChange={(event) => onChange({ ...draft, text: event.target.value })}
            />
            <p id={`${id}-help`} className="text-xs text-muted-foreground">
              Write it as JSON. To use a detail of the conversation, put it in as a
              whole value: {PLACEHOLDERS.map((name) => `"{{${name}}}"`).join(", ")}.
            </p>
          </>
        ) : (
          <Input
            {...value}
            onChange={(event) => onChange({ ...draft, text: event.target.value })}
          />
        ))}
    </div>
  );
}

/** Runs the tool once, so the person can see whose data comes back. */
function TestPanel({
  fields,
  drafts,
  disabled,
  run,
}: {
  fields: ToolField[];
  drafts: Record<string, InputDraft>;
  disabled: boolean;
  run: (
    args: Record<string, unknown>,
    sample: Partial<Record<McpPlaceholder, string>>,
  ) => Promise<ChannelToolTest>;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ChannelToolTest | null>(null);
  const byAi = fields.filter(({ name }) => drafts[name]?.source === "ai");
  const placeholders = usedPlaceholders(drafts);

  async function test() {
    setError(null);
    setResult(null);
    setTesting(true);
    try {
      const args = argsOf(byAi, values);
      const sample = Object.fromEntries(
        placeholders.map((name) => [name, values[name] ?? ""]),
      );
      setResult(await run(args, sample));
    } catch (e) {
      setError(message(e));
    } finally {
      setTesting(false);
    }
  }

  if (!open)
    return (
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Try it out
      </Button>
    );
  const input = (name: string, label: string) => (
    <div key={name} className="space-y-1.5">
      <Label htmlFor={`lookup-test-${name}`}>{label}</Label>
      <Input
        id={`lookup-test-${name}`}
        value={values[name] ?? ""}
        onChange={(event) => setValues({ ...values, [name]: event.target.value })}
      />
    </div>
  );
  return (
    <section
      aria-label="Try it out"
      className="space-y-4 rounded-md border bg-muted/30 p-4"
    >
      <p className="text-sm">
        Runs the tool once on the real server, with details you enter here.
      </p>
      {placeholders.map((name) => input(name, PLACEHOLDER_LABELS[name]))}
      {byAi.map(({ name }) => input(name, `${name}, in place of AI`))}
      <Button
        type="button"
        variant="outline"
        disabled={disabled || testing}
        onClick={() => void test()}
      >
        {testing ? "Running…" : "Run"}
      </Button>
      <div role="status" className="space-y-3 text-sm">
        {error && <p className="text-destructive">{error}</p>}
        {result && (
          <>
            <p className="font-medium">
              {result.ok ? "It returned:" : "The tool reported a problem:"}
            </p>
            <pre className="max-h-72 overflow-auto rounded-md border bg-background p-3 font-mono text-xs break-words whitespace-pre-wrap">
              {result.text}
            </pre>
            <details>
              <summary className="w-fit cursor-pointer text-muted-foreground">
                Inputs that were sent
              </summary>
              <pre className="mt-2 overflow-auto rounded-md border bg-background p-3 font-mono text-xs">
                {JSON.stringify(result.args, null, 2)}
              </pre>
            </details>
          </>
        )}
      </div>
    </section>
  );
}
