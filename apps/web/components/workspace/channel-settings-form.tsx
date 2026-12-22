"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type { ContentScope, ContentScopeKind } from "@frontlit/api-contract";
import { ApiError } from "@/lib/api-client";
import { updateChannel, type ChannelConnection, type Channels } from "@/lib/api";
import { Banner } from "@/components/workspace/banner";
import { ChatAppFields } from "@/components/workspace/chat-app-fields";
import { Button } from "@/components/ui/codelit/button";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Checkbox } from "@/components/ui/codelit/checkbox";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/codelit/radio-group";
import { Switch } from "@/components/ui/codelit/switch";

const KINDS: { kind: ContentScopeKind; label: string }[] = [
  { kind: "page", label: "Website pages" },
  { kind: "blog", label: "Blog" },
  { kind: "changelog", label: "Changelog" },
  { kind: "api-operation", label: "API reference" },
];

const NOTHING: ContentScope = { docSectionIds: [], unsectionedDocs: false, kinds: [] };

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? [...list, value] : list.filter((item) => item !== value);
}

export function ChannelSettingsForm({
  initial,
  aiConfigured,
  docSections,
  readOnly,
}: {
  initial: ChannelConnection;
  aiConfigured: boolean;
  docSections: Channels["docSections"];
  readOnly?: boolean;
}) {
  const [connection, setConnection] = useState(initial);
  const [topicsText, setTopicsText] = useState(initial.escalateTopics.join(", "));
  const [saving, setSaving] = useState(false);
  const disabled = readOnly || saving;
  const isChatApp = connection.name !== null;

  const change = (patch: Partial<ChannelConnection>) =>
    setConnection((current) => ({ ...current, ...patch }));

  async function save() {
    setSaving(true);
    // Drop sections that were deleted, so their warning goes away.
    const { contentScope } = connection;
    const known = new Set(docSections.map((section) => section.sectionId));
    try {
      const updated = await updateChannel(connection.connectionId, {
        autoReply: connection.autoReply,
        escalateOnVisitorRequest: connection.escalateOnVisitorRequest,
        escalateWhenUnsure: connection.escalateWhenUnsure,
        escalateTopics: topicsText
          .split(",")
          .map((topic) => topic.trim())
          .filter(Boolean),
        escalateAfterBotTurns: connection.escalateAfterBotTurns,
        ...(isChatApp
          ? {
              listensInIds: connection.listensIn.map(({ id }) => id),
              staffRoleIds: connection.staffRoleIds,
            }
          : {}),
        contentScope: contentScope && {
          ...contentScope,
          docSectionIds: contentScope.docSectionIds.filter((id) => known.has(id)),
        },
      });
      setConnection(updated);
      setTopicsText(updated.escalateTopics.join(", "));
      toast.success("Channel settings saved.");
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Failed to save channel settings.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {isChatApp && !readOnly && initial.status !== "error" && (
        <ChatAppFields connection={connection} disabled={disabled} onChange={change} />
      )}

      <Card>
        <CardContent className="space-y-5">
          <h2 className="text-base font-semibold">AI replies</h2>
          {!aiConfigured && (
            <p className="text-sm text-muted-foreground">
              <Link href="/settings/ai" className="underline">
                Set up AI
              </Link>{" "}
              to turn on AI replies.
            </p>
          )}
          <SwitchRow
            id="auto-reply"
            label="Reply with AI"
            description="AI answers from your published content and hands off to your team when needed."
            checked={connection.autoReply}
            // Turning it off must stay possible after AI is removed.
            disabled={disabled || (!aiConfigured && !connection.autoReply)}
            onChange={(autoReply) => change({ autoReply })}
          />
          <SwitchRow
            id="escalate-on-request"
            label="Hand off when someone asks for a person"
            checked={connection.escalateOnVisitorRequest}
            disabled={disabled}
            onChange={(escalateOnVisitorRequest) =>
              change({ escalateOnVisitorRequest })
            }
          />
          <SwitchRow
            id="escalate-when-unsure"
            label="Offer a teammate when the content has no answer"
            description="AI hands off only after the person says yes."
            checked={connection.escalateWhenUnsure}
            disabled={disabled}
            onChange={(escalateWhenUnsure) => change({ escalateWhenUnsure })}
          />
          <div className="space-y-1.5">
            <Label htmlFor="escalate-topics">Topics to always hand off</Label>
            <Input
              id="escalate-topics"
              value={topicsText}
              disabled={disabled}
              placeholder="refund, cancel, legal"
              aria-describedby="escalate-topics-help"
              onChange={(event) => setTopicsText(event.target.value)}
            />
            <p id="escalate-topics-help" className="text-xs text-muted-foreground">
              Separate topics with commas. Similar meanings count.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="escalate-cap">Hand off after this many AI replies</Label>
            <Input
              id="escalate-cap"
              type="number"
              min={1}
              max={100}
              disabled={disabled}
              value={connection.escalateAfterBotTurns ?? ""}
              placeholder="No limit"
              onChange={(event) =>
                change({
                  escalateAfterBotTurns: event.target.value
                    ? Number(event.target.value)
                    : null,
                })
              }
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-5">
          <div>
            <h2 id="answers-from" className="text-base font-semibold">
              Answers from
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Limits AI replies in this channel. Search on your website doesn&apos;t
              change.
            </p>
          </div>
          <ContentScopeField
            value={connection.contentScope}
            docSections={docSections}
            disabled={disabled}
            onChange={(contentScope) => change({ contentScope })}
          />
        </CardContent>
      </Card>

      {!readOnly && (
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      )}
    </form>
  );
}

function SwitchRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        {description && (
          <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-help` : undefined}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function ContentScopeField({
  value,
  docSections,
  disabled,
  onChange,
}: {
  value: ContentScope | null;
  docSections: Channels["docSections"];
  disabled?: boolean;
  onChange: (value: ContentScope | null) => void;
}) {
  // Kept while "Everything" is selected, so switching back restores it.
  const [chosen, setChosen] = useState(value ?? NOTHING);
  const update = (next: ContentScope) => {
    setChosen(next);
    onChange(next);
  };
  const known = new Set(docSections.map((section) => section.sectionId));
  const missing = value?.docSectionIds.filter((id) => !known.has(id)) ?? [];
  const empty =
    value !== null &&
    value.docSectionIds.length === missing.length &&
    !value.unsectionedDocs &&
    value.kinds.length === 0;

  return (
    <div className="space-y-4">
      <RadioGroup
        aria-labelledby="answers-from"
        value={value ? "chosen" : "everything"}
        disabled={disabled}
        onValueChange={(next) => onChange(next === "chosen" ? chosen : null)}
      >
        <Label className="flex items-center gap-2 font-normal">
          <RadioGroupItem value="everything" />
          Everything published
        </Label>
        <Label className="flex items-center gap-2 font-normal">
          <RadioGroupItem value="chosen" />
          Only what I choose
        </Label>
      </RadioGroup>

      {value && (
        <div className="space-y-5 border-l border-border pl-5">
          <fieldset className="space-y-2.5">
            <legend className="mb-2.5 text-sm font-medium">Docs</legend>
            {docSections.map((section) => (
              <ScopeCheckbox
                key={section.sectionId}
                label={section.name}
                checked={value.docSectionIds.includes(section.sectionId)}
                disabled={disabled}
                onChange={(on) =>
                  update({
                    ...value,
                    docSectionIds: toggle(value.docSectionIds, section.sectionId, on),
                  })
                }
              />
            ))}
            <ScopeCheckbox
              label={docSections.length ? "Docs outside any section" : "All docs"}
              checked={value.unsectionedDocs}
              disabled={disabled}
              onChange={(unsectionedDocs) => update({ ...value, unsectionedDocs })}
            />
          </fieldset>
          <fieldset className="space-y-2.5">
            <legend className="mb-2.5 text-sm font-medium">Other content</legend>
            {KINDS.map(({ kind, label }) => (
              <ScopeCheckbox
                key={kind}
                label={label}
                checked={value.kinds.includes(kind)}
                disabled={disabled}
                onChange={(on) =>
                  update({ ...value, kinds: toggle(value.kinds, kind, on) })
                }
              />
            ))}
          </fieldset>
          <p className="text-xs text-muted-foreground">
            Sections you add later stay out until you choose them.
          </p>
        </div>
      )}

      {(missing.length > 0 || empty) && (
        <div role="status">
          <Banner variant="warning">
            {missing.length > 0 &&
              (missing.length === 1
                ? "A docs section you chose was deleted. "
                : `${missing.length} docs sections you chose were deleted. `)}
            {empty
              ? "Nothing is selected, so AI can't answer questions in this channel."
              : "AI still answers from the rest."}
          </Banner>
        </div>
      )}
    </div>
  );
}

function ScopeCheckbox({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Label className="flex items-center gap-2 font-normal">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      {label}
    </Label>
  );
}
