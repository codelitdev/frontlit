"use client";

import { useState } from "react";
import { toast } from "sonner";
import { docsLocaleName } from "@frontlit/api-contract";
import { ApiError } from "@/lib/api-client";
import { createPage, type Page } from "@/lib/api";
import { Button } from "@/components/ui/codelit/button";
import { SiteLanguageSelect } from "@/components/website/site-language-select";

const editorPath = (pageId: string) => `/editor/pages/${pageId}`;

/**
 * The builder's language switcher (pages i18n PRD P7): opens this page in
 * another site language, adding that translation first when it's missing.
 * A full navigation remounts the builder on the other page's draft.
 */
export function PageLanguageSwitcher({
  page,
  defaultLocale,
  locales,
}: {
  page: Page;
  defaultLocale: string;
  locales: string[];
}) {
  const [busy, setBusy] = useState(false);
  const sourceId = page.translationOf ?? page.pageId;
  const current = page.locale ?? defaultLocale;

  async function open(locale: string) {
    if (locale === current) return;
    if (locale === defaultLocale) {
      window.location.assign(editorPath(sourceId));
      return;
    }
    const existing = page.translations?.find((item) => item.locale === locale);
    if (existing) {
      window.location.assign(editorPath(existing.pageId));
      return;
    }
    setBusy(true);
    try {
      const created = await createPage({ translationOf: sourceId, locale });
      window.location.assign(editorPath(created.pageId));
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Failed to add the translation.",
      );
      setBusy(false);
    }
  }

  return (
    <SiteLanguageSelect
      value={current}
      defaultLocale={defaultLocale}
      locales={locales}
      onChange={open}
      disabled={busy}
      ariaLabel="Page language"
      testId="page-language-select"
      describe={(locale) =>
        locale === defaultLocale ||
        page.translations?.some((item) => item.locale === locale)
          ? null
          : "(add translation)"
      }
    />
  );
}

/** Notices for a translation: outdated, and its own header and footer. */
export function TranslationNotice({
  page,
  onMarkCurrent,
  onResetSharedWidgets,
}: {
  page: Page;
  onMarkCurrent: () => Promise<void>;
  onResetSharedWidgets: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  if (!page.locale) return null;
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };
  const language = docsLocaleName(page.locale);
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-2 text-sm">
      {page.outdated && (
        <div
          role="status"
          data-testid="translation-outdated"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[var(--warning-soft)] px-3 py-2 text-[var(--warning)]"
        >
          <span>
            The source page changed since this {language} translation was last
            published. Update the text, then publish it, or mark it as up to date.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run(onMarkCurrent)}
          >
            Mark as up to date
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
        <span>
          {page.hasLocalizedSharedWidgets
            ? `This page uses the ${language} header and footer. Edits to them change every ${language} page.`
            : `This page uses the default header and footer. Editing them here creates a ${language} version.`}{" "}
          The name and URL come from the source page.
        </span>
        {page.hasLocalizedSharedWidgets && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run(onResetSharedWidgets)}
          >
            Use the default header and footer
          </Button>
        )}
      </div>
    </div>
  );
}
