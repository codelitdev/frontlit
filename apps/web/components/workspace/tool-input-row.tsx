"use client";

import {
  PLACEHOLDER_LABELS,
  type InputDraft,
  type InputSource,
  type Placeholder,
  type ToolField,
} from "@/lib/mcp-tool-inputs";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";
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

/** Where one input of a tool gets its value. */
export function ToolInputRow({
  field,
  draft,
  placeholders,
  fromLabel,
  allowAi = false,
  onChange,
}: {
  field: ToolField;
  draft: InputDraft;
  /** The details that can fill it in, and what they come from. */
  placeholders: readonly Placeholder[];
  fromLabel: string;
  allowAi?: boolean;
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
          {allowAi && <SelectItem value="ai">AI decides</SelectItem>}
          <SelectItem value="fixed">Always the same value</SelectItem>
          {!field.required && <SelectItem value="none">Leave out</SelectItem>}
          <SelectGroup>
            <SelectLabel>{fromLabel}</SelectLabel>
            {placeholders.map((name) => (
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
              Write it as JSON. To use one of the details above, put it in as a whole
              value: {placeholders.map((name) => `"{{${name}}}"`).join(", ")}.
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
