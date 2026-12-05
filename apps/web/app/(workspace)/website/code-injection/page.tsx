"use client";

import { useEffect, useState } from "react";
import type { CookieCategory, OptionalCookieCategory } from "@frontlit/api-contract";
import { getTeamSettings, updateTeamSettings, type TeamSettings } from "@/lib/api";
import { PageHeader } from "@/components/workspace/page-header";
import { Loading } from "@/components/workspace/loading";
import { ScrollablePage } from "@/components/workspace/scrollable-page";
import { Banner } from "@/components/workspace/banner";
import { Label } from "@/components/ui/codelit/label";
import { Input } from "@/components/ui/codelit/input";
import { Textarea } from "@/components/ui/codelit/textarea";
import { Switch } from "@/components/ui/codelit/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/codelit/select";
import { Card, CardContent } from "@/components/ui/codelit/card";
import { Button } from "@/components/ui/codelit/button";
import { useSetBreadcrumb } from "@/components/workspace/breadcrumb-context";
import { docsLocaleName } from "@frontlit/api-contract";
import { SiteLanguageSelect } from "@/components/website/site-language-select";
import { ConsentLookup } from "@/components/website/consent-lookup";
import {
  bannerCategories,
  bannerPlaceholders,
  CATEGORY_LABELS,
  CODE_CATEGORY_OPTIONS,
  type CookieBannerDraft,
  categoriesForOption,
  codeCategoryOption,
  cookieBannerPatch,
  draftFromSettings,
  hasOwnBannerText,
  isValidPolicyUrl,
  sameCategories,
  withBannerText,
} from "@/lib/cookie-consent";

type CodeDraft = {
  codeInjectionHead: string;
  codeInjectionBody: string;
  codeInjectionHeadCategories: CookieCategory[];
  codeInjectionBodyCategories: CookieCategory[];
};

function codeDraft(settings: TeamSettings): CodeDraft {
  return {
    codeInjectionHead: settings.codeInjectionHead ?? "",
    codeInjectionBody: settings.codeInjectionBody ?? "",
    codeInjectionHeadCategories: settings.codeInjectionHeadCategories,
    codeInjectionBodyCategories: settings.codeInjectionBodyCategories,
  };
}

function codePatch(saved: CodeDraft, draft: CodeDraft): Partial<CodeDraft> {
  const patch: Partial<CodeDraft> = {};
  if (saved.codeInjectionHead !== draft.codeInjectionHead)
    patch.codeInjectionHead = draft.codeInjectionHead;
  if (saved.codeInjectionBody !== draft.codeInjectionBody)
    patch.codeInjectionBody = draft.codeInjectionBody;
  if (
    !sameCategories(
      saved.codeInjectionHeadCategories,
      draft.codeInjectionHeadCategories,
    )
  )
    patch.codeInjectionHeadCategories = draft.codeInjectionHeadCategories;
  if (
    !sameCategories(
      saved.codeInjectionBodyCategories,
      draft.codeInjectionBodyCategories,
    )
  )
    patch.codeInjectionBodyCategories = draft.codeInjectionBodyCategories;
  return patch;
}

function CategorySelect({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: CookieCategory[];
  disabled?: boolean;
  onChange: (value: CookieCategory[]) => void;
}) {
  const selected = codeCategoryOption(value);
  const option = CODE_CATEGORY_OPTIONS.find((item) => item.value === selected);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Cookie category</Label>
      <Select
        value={selected ?? "custom"}
        disabled={disabled}
        onValueChange={(next) => {
          const categories = categoriesForOption(next);
          if (categories) onChange(categories);
        }}
      >
        <SelectTrigger id={id} className="sm:max-w-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CODE_CATEGORY_OPTIONS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
          {selected ? null : (
            <SelectItem value="custom" disabled>
              {value.map((category) => CATEGORY_LABELS[category]).join(" and ")}
            </SelectItem>
          )}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {option?.description ?? "Runs after a visitor accepts all of these categories."}
      </p>
    </div>
  );
}

export default function CodeInjectionPage() {
  useSetBreadcrumb([
    { label: "Website", href: "/website?tab=pages" },
    { label: "Code injection" },
  ]);
  const [savedCode, setSavedCode] = useState<CodeDraft | null>(null);
  const [code, setCode] = useState<CodeDraft | null>(null);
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
    const nextCode = codeDraft(settings);
    const siteLanguages = {
      defaultLocale: settings.defaultLocale,
      locales: settings.locales.filter((locale) => locale !== settings.defaultLocale),
    };
    const nextBanner = draftFromSettings(settings.cookieConsent, siteLanguages);
    setLanguages(siteLanguages);
    setSavedCode(nextCode);
    setCode(nextCode);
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

  if (loading || !code || !savedCode || !banner || !savedBanner) {
    return (
      <ScrollablePage>{error ? <Banner>{error}</Banner> : <Loading />}</ScrollablePage>
    );
  }

  const pendingCode = codePatch(savedCode, code);
  const pendingBanner = cookieBannerPatch(savedBanner, banner);
  const policyUrlValid = isValidPolicyUrl(banner.policyUrl);
  const changed = Object.keys(pendingCode).length > 0 || pendingBanner !== null;
  const locale =
    bannerLocale && banner.texts[bannerLocale] ? bannerLocale : banner.defaultLocale;
  const text = banner.texts[locale]!;
  const placeholders = bannerPlaceholders(locale);
  const languageName = docsLocaleName(locale);
  const isDefaultLanguage = locale === banner.defaultLocale;
  const setText = (change: Partial<typeof text>) =>
    setBanner(withBannerText(banner, locale, (current) => ({ ...current, ...change })));
  const listed = bannerCategories([
    { code: code.codeInjectionHead, categories: code.codeInjectionHeadCategories },
    { code: code.codeInjectionBody, categories: code.codeInjectionBodyCategories },
  ]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !changed || !policyUrlValid) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      apply(
        await updateTeamSettings({
          ...pendingCode,
          ...(pendingBanner ? { cookieConsent: pendingBanner } : {}),
        }),
      );
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Only the team owner can edit code injection.",
      );
    } finally {
      setSaving(false);
    }
  }

  const setCategoryText = (
    id: OptionalCookieCategory,
    key: "description" | "services",
    value: string,
  ) =>
    setBanner(
      withBannerText(banner, locale, (current) => ({
        ...current,
        categories: {
          ...current.categories,
          [id]: { ...current.categories[id], [key]: value },
        },
      })),
    );

  return (
    <ScrollablePage>
      <div className="max-w-2xl space-y-6">
        <form className="space-y-6" onSubmit={(event) => void save(event)}>
          <PageHeader
            title="Code injection"
            description="Add third-party scripts (analytics, chat tools, pixels) to your public site. This is arbitrary script on your own site — only the team owner can edit it, and it never runs in this workspace."
          />

          {error && <Banner>{error}</Banner>}
          {saved && !changed && (
            <Banner variant="success">Code injection saved.</Banner>
          )}

          <Card>
            <CardContent className="space-y-6">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="code-head">Head</Label>
                  <Textarea
                    id="code-head"
                    value={code.codeInjectionHead}
                    onChange={(e) =>
                      setCode({ ...code, codeInjectionHead: e.target.value })
                    }
                    disabled={saving}
                    rows={6}
                    placeholder="<script>...</script>"
                    className="font-mono text-xs"
                  />
                </div>
                <CategorySelect
                  id="code-head-category"
                  value={code.codeInjectionHeadCategories}
                  disabled={saving}
                  onChange={(categories) =>
                    setCode({ ...code, codeInjectionHeadCategories: categories })
                  }
                />
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="code-body">Body</Label>
                  <Textarea
                    id="code-body"
                    value={code.codeInjectionBody}
                    onChange={(e) =>
                      setCode({ ...code, codeInjectionBody: e.target.value })
                    }
                    disabled={saving}
                    rows={6}
                    placeholder="<script>...</script>"
                    className="font-mono text-xs"
                  />
                </div>
                <CategorySelect
                  id="code-body-category"
                  value={code.codeInjectionBodyCategories}
                  disabled={saving}
                  onChange={(categories) =>
                    setCode({ ...code, codeInjectionBodyCategories: categories })
                  }
                />
              </div>

              <p className="text-sm text-muted-foreground">
                Mixed code? Give a snippet its own category with{" "}
                <code className="font-mono text-xs">
                  {'<script type="text/plain" data-category="analytics">'}
                </code>
                {
                  ". Tagged snippets wait for their own category instead of the field’s."
                }
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-6">
              <div>
                <h2 className="text-base font-semibold">Cookie banner</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Asks visitors before the code above runs. It shows only when your code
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
                      ? "What visitors read about each category your code uses."
                      : "Your code doesn't use any category that needs consent yet, so no banner shows."}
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
                        onChange={(e) =>
                          setCategoryText(id, "description", e.target.value)
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`cookie-category-${id}-services`}>
                        Services used
                      </Label>
                      <Input
                        id={`cookie-category-${id}-services`}
                        value={text.categories[id].services}
                        placeholder="For example: Google Analytics, Meta Pixel"
                        maxLength={500}
                        disabled={saving}
                        onChange={(e) =>
                          setCategoryText(id, "services", e.target.value)
                        }
                      />
                    </div>
                  </fieldset>
                ))}
              </div>
            </CardContent>
          </Card>

          <Button type="submit" disabled={saving || !changed || !policyUrlValid}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </form>
        {savedBanner.enabled && <ConsentLookup />}
      </div>
    </ScrollablePage>
  );
}
