"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { DOCS_LOCALES, docsLocaleName } from "@frontlit/api-contract";
import {
  getDocumentationSettings,
  getTeamSettings,
  listAllDocumentationPages,
  listPages,
  updateTeamSettings,
  type DocumentationPage,
  type Page,
} from "@/lib/api";
import { PageHeader } from "@/components/workspace/page-header";
import { Loading } from "@/components/workspace/loading";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { Banner } from "@/components/workspace/banner";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Button } from "@/components/ui/codelit/button";
import { Checkbox } from "@/components/ui/codelit/checkbox";
import { Label } from "@/components/ui/codelit/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";

type Languages = { defaultLocale: string; locales: string[] };

/** Website → Languages (pages i18n PRD P1): one language list for pages
 * and docs. */
export default function LanguagesPage() {
  useSetBreadcrumb([
    { label: "Website", href: "/website?tab=pages" },
    { label: "Languages" },
  ]);
  const [saved, setSaved] = useState<Languages | null>(null);
  const [defaultLocale, setDefaultLocale] = useState("en");
  const [locales, setLocales] = useState<string[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [docs, setDocs] = useState<DocumentationPage[]>([]);
  const [gitOwnedDocs, setGitOwnedDocs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [settings, pageList, docList, docsSettings] = await Promise.all([
      getTeamSettings(),
      listPages({ itemsPerPage: 500 }),
      // Members without docs access still manage page languages.
      listAllDocumentationPages().catch(() => [] as DocumentationPage[]),
      getDocumentationSettings().catch(() => null),
    ]);
    const languages = {
      defaultLocale: settings.defaultLocale,
      locales: settings.locales,
    };
    setSaved(languages);
    setDefaultLocale(languages.defaultLocale);
    setLocales(languages.locales);
    setPages(pageList.items);
    setDocs(docList);
    setGitOwnedDocs(docsSettings?.source === "git");
  }, []);

  useEffect(() => {
    load().catch((e) =>
      setError(e instanceof Error ? e.message : "Unable to load languages."),
    );
  }, [load]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await updateTeamSettings({ defaultLocale, locales });
      await load();
      toast.success("Languages saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save languages.");
    } finally {
      setSaving(false);
    }
  }

  if (!saved) {
    return (
      <ScrollablePage>{error ? <Banner>{error}</Banner> : <Loading />}</ScrollablePage>
    );
  }

  const translatedPages = (code: string) =>
    pages.filter((page) => page.translations?.some((t) => t.locale === code)).length;
  const translatedDocs = (code: string) =>
    docs.filter((doc) => doc.translationOf && doc.locale === code).length;
  const docSources = docs.filter((doc) => !doc.translationOf).length;
  const hasTranslations =
    pages.some((page) => page.translations?.length) ||
    docs.some((doc) => doc.translationOf);
  const removed = saved.locales.filter(
    (code) =>
      !locales.includes(code) && translatedPages(code) + translatedDocs(code) > 0,
  );
  const dirty =
    defaultLocale !== saved.defaultLocale || locales.join() !== saved.locales.join();
  const readOnly = gitOwnedDocs || saving;

  return (
    <ScrollablePage>
      <div className="max-w-2xl space-y-6">
        <PageHeader
          title="Languages"
          description="Publish your site in more than one language. Pages and docs share these languages: translations live at /fr, /fr/pricing, /fr/docs and so on, and the footer links to each language."
        />

        {gitOwnedDocs && (
          <Banner>
            Your docs sync from GitHub, so the repository declares the languages in
            _sections.json.
          </Banner>
        )}
        {error && <Banner>{error}</Banner>}

        <Card>
          <CardContent className="flex flex-col gap-5">
            <div>
              <Label htmlFor="site-default-locale">Default language</Label>
              <Select
                value={defaultLocale}
                onValueChange={(value) => {
                  setDefaultLocale(value);
                  setLocales((current) => current.filter((code) => code !== value));
                }}
                disabled={readOnly || hasTranslations}
              >
                <SelectTrigger id="site-default-locale" className="mt-1">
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
                  : "The language of your existing pages and docs."}
              </p>
            </div>
            <fieldset className="rounded-[0.625rem] border border-border px-4 py-3.5">
              <legend className="px-1 text-sm font-semibold">Translations</legend>
              <div className="flex flex-col gap-3">
                {DOCS_LOCALES.filter((item) => item.code !== defaultLocale).map(
                  (item) => {
                    const id = `site-locale-${item.code}`;
                    const enabled = locales.includes(item.code);
                    return (
                      <div key={item.code} className="flex items-center gap-3">
                        <Checkbox
                          id={id}
                          checked={enabled}
                          disabled={readOnly}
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
                        {enabled && (
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {translatedPages(item.code)} of {pages.length} pages,{" "}
                            {translatedDocs(item.code)} of {docSources} docs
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
                {removed.map(docsLocaleName).join(", ")} translations leave the live
                site when you save. Their drafts are kept.
              </p>
            )}
            <div>
              <Button type="button" onClick={save} disabled={readOnly || !dirty}>
                {saving ? "Saving…" : "Save languages"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </ScrollablePage>
  );
}
