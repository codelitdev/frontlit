"use client";

import { useEffect, useState } from "react";
import type { CodeSnippetLocation, CookieCategory } from "@frontlit/api-contract";
import { Button } from "@/components/ui/codelit/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/codelit/dialog";
import { Input } from "@/components/ui/codelit/input";
import { Label } from "@/components/ui/codelit/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/codelit/radio-group";
import { Textarea } from "@/components/ui/codelit/textarea";
import {
  CODE_SNIPPET_LIMITS,
  hasSnippetErrors,
  SNIPPET_CATEGORY_OPTIONS,
  SNIPPET_LOCATION_OPTIONS,
  type SnippetDraft,
  validateSnippetDraft,
} from "@/lib/code-snippets";

/**
 * Add or edit one code snippet. `onSave` persists it; the dialog stays open
 * with the error when saving fails.
 */
export function CodeSnippetDialog({
  open,
  initial,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  initial: SnippetDraft;
  onOpenChange: (open: boolean) => void;
  onSave: (draft: SnippetDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(initial);
    setSubmitted(false);
    setError(null);
  }, [open, initial]);

  const errors = validateSnippetDraft(draft);
  const shown = submitted ? errors : {};
  const editing = Boolean(initial.id);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (saving || hasSnippetErrors(errors)) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the snippet.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="flex max-h-[min(90vh,46rem)] max-w-xl flex-col overflow-hidden p-0">
        <form
          className="flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          <DialogHeader className="shrink-0 px-6 pt-6">
            <DialogTitle>{editing ? "Edit snippet" : "Add snippet"}</DialogTitle>
            <DialogDescription>
              Code added to every page of your public site.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label htmlFor="snippet-name">Name</Label>
              <Input
                id="snippet-name"
                value={draft.name}
                placeholder="Google Analytics"
                maxLength={CODE_SNIPPET_LIMITS.maxNameLength}
                aria-invalid={Boolean(shown.name)}
                disabled={saving}
                autoFocus
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <FieldHint
                error={shown.name}
                hint="Visitors see it in the cookie banner as a service under its category."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="snippet-code">Code</Label>
              <Textarea
                id="snippet-code"
                value={draft.code}
                rows={8}
                placeholder="<script>...</script>"
                aria-invalid={Boolean(shown.code)}
                disabled={saving}
                spellCheck={false}
                className="font-mono text-xs"
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
              />
              <FieldHint error={shown.code} />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Location</legend>
              <RadioGroup
                value={draft.location}
                disabled={saving}
                className="gap-2"
                onValueChange={(location) =>
                  setDraft({ ...draft, location: location as CodeSnippetLocation })
                }
              >
                {SNIPPET_LOCATION_OPTIONS.map((option) => (
                  <Label
                    key={option.value}
                    className="flex items-start gap-3 font-normal"
                    data-testid={`snippet-location-${option.value}`}
                  >
                    <RadioGroupItem value={option.value} className="mt-0.5" />
                    <span>
                      <span className="block font-medium">{option.label}</span>
                      <span className="block text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Cookie category</legend>
              <p className="text-xs text-muted-foreground">
                The code waits until a visitor accepts this category. Code that tracks
                visitors or sets non-essential cookies must not be Necessary. When
                unsure, pick the more restrictive one.
              </p>
              <RadioGroup
                value={draft.category}
                disabled={saving}
                className="gap-2"
                aria-invalid={Boolean(shown.category)}
                onValueChange={(category) =>
                  setDraft({ ...draft, category: category as CookieCategory })
                }
              >
                {SNIPPET_CATEGORY_OPTIONS.map((option) => (
                  <Label
                    key={option.value}
                    className="flex items-start gap-3 rounded-md border p-3 font-normal"
                    data-testid={`snippet-category-${option.value}`}
                  >
                    <RadioGroupItem value={option.value} className="mt-0.5" />
                    <span>
                      <span className="block font-medium">{option.label}</span>
                      <span className="block text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
              <FieldHint error={shown.category} />
            </fieldset>

            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Advanced
              </summary>
              <p className="mt-2 text-muted-foreground">
                To give part of a snippet its own category, tag it with{" "}
                <code className="font-mono text-xs">
                  {'<script type="text/plain" data-category="analytics">'}
                </code>
                . Tagged code waits for its own category instead of the snippet’s.
              </p>
            </details>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mt-0 shrink-0 border-t px-6 py-4">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : editing ? "Save" : "Add snippet"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldHint({ error, hint }: { error?: string; hint?: string }) {
  if (error) {
    return <p className="text-xs text-destructive">{error}</p>;
  }
  return hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null;
}
