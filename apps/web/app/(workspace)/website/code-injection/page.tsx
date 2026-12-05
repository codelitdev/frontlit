"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { CodeSnippet, OptionalCookieCategory } from "@frontlit/api-contract";
import { getTeamSettings, updateTeamSettings, type TeamSettings } from "@/lib/api";
import { PageHeader } from "@/components/workspace/page-header";
import { Loading } from "@/components/workspace/loading";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { Banner } from "@/components/workspace/banner";
import { DeleteConfirm } from "@/components/workspace/delete-confirm";
import { Label } from "@/components/ui/codelit/label";
import { Input } from "@/components/ui/codelit/input";
import { Textarea } from "@/components/ui/codelit/textarea";
import { Switch } from "@/components/ui/codelit/switch";
import { Badge } from "@/components/ui/codelit/badge";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Button } from "@/components/ui/codelit/button";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { docsLocaleName } from "@frontlit/api-contract";
import { SiteLanguageSelect } from "@/components/website/site-language-select";
import { ConsentLookup } from "@/components/website/consent-lookup";
import { CodeSnippetDialog } from "@/components/website/code-snippet-dialog";
import {
  bannerPlaceholders,
  CATEGORY_LABELS,
  type CookieBannerDraft,
  cookieBannerPatch,
  draftFromSettings,
  hasOwnBannerText,
  isValidPolicyUrl,
  withBannerText,
} from "@/lib/cookie-consent";
import {
  bannerCategories,
  bannerServices,
  CODE_SNIPPET_LIMITS,
  canAddSnippet,
  draftFromSnippet,
  emptySnippetDraft,
  listWithoutSnippet,
  listWithSnippet,
  SNIPPET_LOCATION_LABELS,
  type SnippetDraft,
} from "@/lib/code-snippets";

function SnippetList({
  snippets,
  onAdd,
  onEdit,
  onDelete,
}: {
  snippets: CodeSnippet[];
  onAdd: () => void;
  onEdit: (snippet: CodeSnippet) => void;
  onDelete: (snippet: CodeSnippet) => Promise<void>;
}) {
  const full = !canAddSnippet(snippets);
  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Code snippets</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Added to every page, in this order. Each waits for its cookie category.
            </p>
          </div>
          <Button type="button" onClick={onAdd} disabled={full}>
            Add snippet
          </Button>
        </div>
        {full && (
          <p className="text-sm text-muted-foreground">
            You can add up to {CODE_SNIPPET_LIMITS.maxSnippets} snippets.
          </p>
        )}
        {snippets.length === 0 ? (
          <div className="rounded-md border border-dashed p-6 text-center">
            <p className="text-sm font-medium">No code snippets yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add analytics tags, chat widgets or ad pixels. Each snippet waits for
              visitors to accept its cookie category before it runs.
            </p>
          </div>
        ) : (
          <ul className="divide-y rounded-md border" data-testid="code-snippet-list">
            {snippets.map((snippet) => (
              <li
                key={snippet.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3"
              >
                <div className="min-w-0 space-y-1">
                  <p className="truncate font-medium">{snippet.name}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                      {SNIPPET_LOCATION_LABELS[snippet.location]}
                    </Badge>
                    <Badge
                      variant={snippet.category === "necessary" ? "neutral" : "default"}
                    >
                      {CATEGORY_LABELS[snippet.category]}
                    </Badge>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onEdit(snippet)}
                  >
                    Edit
                  </Button>
                  <DeleteConfirm
                    title="Delete snippet?"
                    description={`“${snippet.name}” will be removed from your public site.`}
                    onConfirm={() => onDelete(snippet)}
                    trigger={
                      <Button type="button" variant="outline" size="sm">
                        Delete
                      </Button>
                    }
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function CodeInjectionPage() {
  useSetBreadcrumb([
    { label: "Website", href: "/website?tab=pages" },
    { label: "Code injection" },
  ]);
  const [snippets, setSnippets] = useState<CodeSnippet[] | null>(null);
  const [snippetDraft, setSnippetDraft] = useState<SnippetDraft>(emptySnippetDraft);
  const [snippetDialogOpen, setSnippetDialogOpen] = useState(false);
  const [savedBanner, setSavedBanner] = useState<CookieBannerDraft | null>(null);
  const [banner, setBanner] = useState<CookieBannerDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [languages, setLanguages] = useState({
    defaultLocale: "en",
    locales: [] as string[],
  });
  const [bannerLocale, setBannerLocale] = useState<string | null>(null);

  function apply(settings: TeamSettings) {
    const siteLanguages = {
      defaultLocale: settings.defaultLocale,
      locales: settings.locales.filter((locale) => locale !== settings.defaultLocale),
    };
    const nextBanner = draftFromSettings(settings.cookieConsent, siteLanguages);
    setLanguages(siteLanguages);
    setSnippets(settings.codeSnippets);
    setSavedBanner(nextBanner);
    setBanner(nextBanner);
  }

  useEffect(() => {
    getTeamSettings()
      .then(apply)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Couldn't load code injection."),
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading || !snippets || !banner || !savedBanner) {
    return (
      <ScrollablePage>{error ? <Banner>{error}</Banner> : <Loading />}</ScrollablePage>
    );
  }

  const pendingBanner = cookieBannerPatch(savedBanner, banner);
  const policyUrlValid = isValidPolicyUrl(banner.policyUrl);
  const changed = pendingBanner !== null;
  const locale =
    bannerLocale && banner.texts[bannerLocale] ? bannerLocale : banner.defaultLocale;
  const text = banner.texts[locale]!;
  const placeholders = bannerPlaceholders(locale);
  const languageName = docsLocaleName(locale);
  const isDefaultLanguage = locale === banner.defaultLocale;
  const setText = (change: Partial<typeof text>) =>
    setBanner(withBannerText(banner, locale, (current) => ({ ...current, ...change })));
  const listed = bannerCategories(snippets);
  const services = bannerServices(snippets);

  /** Saves the whole snippet list. Keeps the banner form's unsaved edits. */
  async function saveSnippets(next: Parameters<typeof updateTeamSettings>[0]) {
    const settings = await updateTeamSettings(next);
    setSnippets(settings.codeSnippets);
  }

  function openSnippetDialog(draft: SnippetDraft) {
    setSnippetDraft(draft);
    setSnippetDialogOpen(true);
  }

  async function saveSnippet(draft: SnippetDraft) {
    await saveSnippets({ codeSnippets: listWithSnippet(snippets!, draft) });
    setSnippetDialogOpen(false);
    toast.success(draft.id ? "Snippet saved." : "Snippet added.");
  }

  async function deleteSnippet(snippet: CodeSnippet) {
    try {
      await saveSnippets({ codeSnippets: listWithoutSnippet(snippets!, snippet.id) });
      toast.success("Snippet deleted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't delete the snippet.");
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !changed || !policyUrlValid || !pendingBanner) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      apply(await updateTeamSettings({ cookieConsent: pendingBanner }));
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Only the team owner can edit the banner.",
      );
    } finally {
      setSaving(false);
    }
  }

  const setCategoryDescription = (id: OptionalCookieCategory, description: string) =>
    setBanner(
      withBannerText(banner, locale, (current) => ({
        ...current,
        categories: { ...current.categories, [id]: { description } },
      })),
    );

  return (
    <ScrollablePage>
      <div className="max-w-2xl space-y-6">
        <PageHeader
          title="Code injection"
          description="Add third-party code (analytics, chat tools, pixels) to your public site. This is arbitrary script on your own site — only the team owner can edit it, and it never runs in this workspace."
        />

        <SnippetList
          snippets={snippets}
          onAdd={() => openSnippetDialog(emptySnippetDraft())}
          onEdit={(snippet) => openSnippetDialog(draftFromSnippet(snippet))}
          onDelete={deleteSnippet}
        />
        <CodeSnippetDialog
          open={snippetDialogOpen}
          initial={snippetDraft}
          onOpenChange={setSnippetDialogOpen}
          onSave={saveSnippet}
        />

        <form className="space-y-6" onSubmit={(event) => void save(event)}>
          {error && <Banner>{error}</Banner>}
          {saved && !changed && <Banner variant="success">Cookie banner saved.</Banner>}

          <Card>
            <CardContent className="space-y-6">
              <div>
                <h2 className="text-base font-semibold">Cookie banner</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Asks visitors before your snippets run. It shows only when a snippet
                  needs consent, and a Cookie settings link is added to your footer.
                </p>
              </div>

              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="cookie-consent-enabled">
                    Ask visitors for consent
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    Code waits until a visitor accepts its category.
                  </p>
                </div>
                <Switch
                  id="cookie-consent-enabled"
                  checked={banner.enabled}
                  disabled={saving}
                  onCheckedChange={(enabled) => setBanner({ ...banner, enabled })}
                />
              </div>
              {banner.enabled ? null : (
                <Banner variant="warning">
                  All of your code runs as soon as a page loads, without asking. If your
                  site has visitors from the EU or the UK, you are responsible for
                  getting their consent another way.
                </Banner>
              )}

              {languages.locales.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium">Banner language</p>
                    <p className="text-xs text-muted-foreground">
                      {isDefaultLanguage
                        ? "The default language's text. The privacy policy link is shared by every language."
                        : hasOwnBannerText(text)
                          ? `${languageName} pages show this text. Empty fields use the built-in ${languageName} text.`
                          : `${languageName} pages show the built-in ${languageName} text until you write your own.`}
                    </p>
                  </div>
                  <SiteLanguageSelect
                    value={locale}
                    defaultLocale={banner.defaultLocale}
                    locales={languages.locales}
                    onChange={setBannerLocale}
                    disabled={saving}
                    ariaLabel="Banner language"
                    testId="cookie-banner-language"
                    describe={(code) =>
                      code !== banner.defaultLocale &&
                      !hasOwnBannerText(banner.texts[code])
                        ? "(built-in text)"
                        : null
                    }
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="cookie-banner-title">Title</Label>
                <Input
                  id="cookie-banner-title"
                  value={text.title}
                  placeholder={placeholders?.title ?? `Built-in ${languageName} title`}
                  maxLength={200}
                  disabled={saving}
                  onChange={(e) => setText({ title: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cookie-banner-description">Description</Label>
                <Textarea
                  id="cookie-banner-description"
                  rows={3}
                  value={text.description}
                  placeholder={
                    placeholders?.description ?? `Built-in ${languageName} description`
                  }
                  maxLength={2000}
                  disabled={saving}
                  onChange={(e) => setText({ description: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  Leave a field empty to use the built-in {languageName} text.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cookie-banner-policy">Privacy policy link</Label>
                <Input
                  id="cookie-banner-policy"
                  value={banner.policyUrl}
                  placeholder="/privacy"
                  aria-invalid={!policyUrlValid}
                  disabled={saving}
                  onChange={(e) => setBanner({ ...banner, policyUrl: e.target.value })}
                />
                <p
                  className={`text-xs ${policyUrlValid ? "text-muted-foreground" : "text-destructive"}`}
                >
                  {policyUrlValid
                    ? "Empty links your Privacy policy page (/privacy) while it's published."
                    : "Use a path on your site (like /privacy) or an http(s) link."}
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium">Categories</p>
                  <p className="text-sm text-muted-foreground">
                    {listed.length > 0
                      ? "What visitors read about each category your snippets use."
                      : "None of your snippets needs consent yet, so no banner shows."}
                  </p>
                </div>
                {listed.map((id) => (
                  <fieldset key={id} className="space-y-3 rounded-md border p-4">
                    <legend className="px-1 text-sm font-medium">
                      {CATEGORY_LABELS[id]}
                    </legend>
                    <div className="space-y-1.5">
                      <Label htmlFor={`cookie-category-${id}-description`}>
                        Description
                      </Label>
                      <Textarea
                        id={`cookie-category-${id}-description`}
                        rows={2}
                        value={text.categories[id].description}
                        placeholder={
                          placeholders?.categories[id] ??
                          `Built-in ${languageName} description`
                        }
                        maxLength={1000}
                        disabled={saving}
                        onChange={(e) => setCategoryDescription(id, e.target.value)}
                      />
                    </div>
                    {services[id] && (
                      <p
                        className="text-sm text-muted-foreground"
                        data-testid={`cookie-category-${id}-services`}
                      >
                        Services used: {services[id]}{" "}
                        <span className="text-xs">(from your snippets)</span>
                      </p>
                    )}
                  </fieldset>
                ))}
              </div>
            </CardContent>
          </Card>

          <Button type="submit" disabled={saving || !changed || !policyUrlValid}>
            {saving ? "Saving…" : "Save banner"}
          </Button>
        </form>
        {savedBanner.enabled && <ConsentLookup />}
      </div>
    </ScrollablePage>
  );
}
