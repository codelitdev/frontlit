"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { DOCS_LOCALES, docsLocaleName } from "@frontlit/api-contract";
import { ApiError } from "@/lib/api-client";
import {
  createDocumentationPage,
  getDocumentationSettings,
  listAllDocumentationPages,
  updateDocumentationSettings,
  type DocumentationPage,
  type DocumentationTranslationState,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/codelit/button";
import { Checkbox } from "@/components/ui/codelit/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/codelit/dialog";
import { Label } from "@/components/ui/codelit/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/codelit/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";

export const docEditorPath = (documentId: string) =>
  `/editor/content/documentation/${documentId}`;

/** Short status words for a page in one language (docs i18n PRD D9.2). */
export function translationStatusLabel(state?: DocumentationTranslationState) {
  if (!state) return "Not translated";
  if (state.outdated) return "Outdated";
  if (state.status === "draft") return "Draft";
  if (state.status === "published_with_changes") return "Edited";
  return "Live";
}

/** One compact chip per extra language on a source page's row. */
export function TranslationChips({
  doc,
  locales,
  onAdd,
}: {
  doc: DocumentationPage;
  locales: string[];
  /** Absent for Git-owned docs, where translations are added as files. */
  onAdd?: (locale: string) => void;
}) {
  if (!locales.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {locales.map((locale) => {
        const state = doc.translations?.[locale];
        const label = translationStatusLabel(state);
        const className = cn(
          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tabular-nums",
          !state && "text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
          state?.outdated && "bg-[var(--warning-soft)] text-[var(--warning)]",
          state && !state.outdated && state.status === "published"
            ? "bg-[var(--success-soft)] text-[var(--success)]"
            : state && !state.outdated && "bg-muted text-muted-foreground",
        );
        const text = (
          <>
            {locale}
            <span className="font-medium normal-case">{label}</span>
          </>
        );
        const name = `${docsLocaleName(locale)}: ${label}`;
        return state ? (
          <Link
            key={locale}
            href={docEditorPath(state.documentId)}
            className={className}
            aria-label={`${name}. Open translation`}
            title={name}
          >
            {text}
          </Link>
        ) : !onAdd ? (
          <span key={locale} className={className} title={name}>
            {text}
          </span>
        ) : (
          <button
            key={locale}
            type="button"
            className={cn(className, "hover:bg-muted")}
            onClick={() => onAdd(locale)}
            aria-label={`${name}. Add translation`}
            title={`${name}. Add translation`}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Creates a translation of a default-language page, then opens it. Starts from
 * a copy of the source (the default) or blank.
 */
export function AddTranslationDialog({
  source,
  locales,
  defaultLocale,
  locale: initialLocale,
  open,
  onOpenChange,
}: {
  source: DocumentationPage | null;
  locales: string[];
  defaultLocale: string;
  locale?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const available = locales.filter((l) => !source?.translations?.[l]);
  const [locale, setLocale] = useState<string | null>(null);
  const [start, setStart] = useState<"copy" | "blank">("copy");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = locale ?? initialLocale ?? available[0] ?? "";

  async function create() {
    if (!source || !chosen) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createDocumentationPage({
        title: source.draftTitle,
        translationOf: source.documentId,
        locale: chosen,
        ...(start === "blank" ? { markdown: "" } : {}),
      });
      onOpenChange(false);
      router.push(docEditorPath(created.documentId));
    } catch (e) {
      const message =
        e instanceof ApiError ? e.message : "Unable to add the translation.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        if (!value) {
          setLocale(null);
          setStart("copy");
          setError(null);
        }
        onOpenChange(value);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add translation</DialogTitle>
          <DialogDescription>
            Translate “{source?.draftTitle}”. The translation uses this page’s section
            and order, and its own draft and publishing.
          </DialogDescription>
        </DialogHeader>
        {available.length === 0 ? (
          <p className="mt-5 text-sm text-muted-foreground">
            This page is already translated into every enabled language.
          </p>
        ) : (
          <div className="mt-5 space-y-5">
            <div>
              <Label htmlFor="translation-locale">Language</Label>
              <Select value={chosen} onValueChange={setLocale} disabled={busy}>
                <SelectTrigger id="translation-locale" className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {available.map((code) => (
                    <SelectItem key={code} value={code}>
                      {docsLocaleName(code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Start from</legend>
              <RadioGroup
                value={start}
                onValueChange={(value) => setStart(value as "copy" | "blank")}
                disabled={busy}
              >
                <Label className="flex items-center gap-3 font-normal">
                  <RadioGroupItem value="copy" />A copy of the{" "}
                  {docsLocaleName(defaultLocale)} page
                </Label>
                <Label className="flex items-center gap-3 font-normal">
                  <RadioGroupItem value="blank" />A blank page
                </Label>
              </RadioGroup>
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || !chosen || !available.length}
            onClick={create}
          >
            {busy ? "Adding…" : "Add translation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Docs settings → Languages (docs i18n PRD D1, D9.2). */
export function DocumentationLanguagesSettings({
  onChanged,
  triggerLabel = "Configure",
}: {
  onChanged: () => Promise<void>;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState<{ defaultLocale: string; locales: string[] }>({
    defaultLocale: "en",
    locales: [],
  });
  const [defaultLocale, setDefaultLocale] = useState("en");
  const [locales, setLocales] = useState<string[]>([]);
  const [docs, setDocs] = useState<DocumentationPage[]>([]);

  async function load() {
    setOpen(true);
    setBusy(true);
    setError(null);
    try {
      const [settings, pages] = await Promise.all([
        getDocumentationSettings(),
        listAllDocumentationPages(),
      ]);
      setVersion(settings.draftVersion);
      setSaved({ defaultLocale: settings.defaultLocale, locales: settings.locales });
      setDefaultLocale(settings.defaultLocale);
      setLocales(settings.locales);
      setDocs(pages);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load languages.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateDocumentationSettings({
        expectedDocsDraftVersion: version,
        defaultLocale,
        locales,
      });
      await onChanged();
      toast.success("Languages saved");
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save languages.");
    } finally {
      setBusy(false);
    }
  }

  const sources = docs.filter((doc) => !doc.translationOf);
  const translated = (code: string) =>
    docs.filter((doc) => doc.translationOf && doc.locale === code).length;
  const hasTranslations = docs.some((doc) => doc.translationOf);
  const removed = saved.locales.filter(
    (code) => !locales.includes(code) && translated(code) > 0,
  );
  const dirty =
    defaultLocale !== saved.defaultLocale || locales.join() !== saved.locales.join();

  return (
    <>
      <Button variant="outline" size="sm" onClick={load}>
        {triggerLabel}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>Languages</DialogTitle>
            <DialogDescription>
              Write your docs in one language, then translate pages into others. Readers
              find translations at /fr/docs, /de/docs and so on.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div>
              <Label htmlFor="docs-default-locale">Default language</Label>
              <Select
                value={defaultLocale}
                onValueChange={(value) => {
                  setDefaultLocale(value);
                  setLocales((current) => current.filter((code) => code !== value));
                }}
                disabled={busy || hasTranslations}
              >
                <SelectTrigger id="docs-default-locale" className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOCS_LOCALES.map((item) => (
                    <SelectItem key={item.code} value={item.code}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasTranslations
                  ? "Locked while translations exist."
                  : "The language of your existing pages, served at /docs."}
              </p>
            </div>
            <fieldset className="rounded-[0.625rem] border border-border px-4 py-3.5">
              <legend className="px-1 text-sm font-semibold">Translations</legend>
              <div className="flex flex-col gap-3">
                {DOCS_LOCALES.filter((item) => item.code !== defaultLocale).map(
                  (item) => {
                    const id = `docs-locale-${item.code}`;
                    const enabled = locales.includes(item.code);
                    return (
                      <div key={item.code} className="flex items-center gap-3">
                        <Checkbox
                          id={id}
                          checked={enabled}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setLocales((current) =>
                              checked
                                ? DOCS_LOCALES.map((l) => l.code as string).filter(
                                    (code) =>
                                      code === item.code || current.includes(code),
                                  )
                                : current.filter((code) => code !== item.code),
                            )
                          }
                        />
                        <Label htmlFor={id} className="flex-1 font-normal">
                          {item.name}
                        </Label>
                        {(enabled || translated(item.code) > 0) && (
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {translated(item.code)} of {sources.length} translated
                          </span>
                        )}
                      </div>
                    );
                  },
                )}
              </div>
            </fieldset>
            {removed.length > 0 && (
              <p className="rounded-[0.625rem] bg-[var(--warning-soft)] px-4 py-3 text-sm">
                {removed.map(docsLocaleName).join(", ")} translations will be
                unpublished at the next publish. Their drafts are kept.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-0 gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy || !version || !dirty} onClick={save}>
              {busy ? "Working…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
