import { SiteLink as Link } from "@/components/site-link";
import { BookOpen, Braces, ChevronRight, Folder, Languages } from "lucide-react";
import { TextRenderer } from "@frontlit/text-editor/renderer";
import type { TextEditorContent } from "@frontlit/text-editor";
import {
  Caption,
  Header1,
  Header4,
  Image,
  PageCard,
  PageCardContent,
  Section,
  Subheader1,
  Text1,
  Text2,
} from "@frontlit/page-builder/primitives/server";
import { getTeamThemeStyle } from "@/lib/team-theme";
import { getSiteHosts } from "@/lib/api";
import type { ThemeStyle } from "@frontlit/page-builder/models";
import { DocsSearch } from "@/components/docs-search";
import { collectionHref, type DocsCollection, type DocsNavItem } from "@/lib/docs-tree";
import { ApiNavGroups } from "@/components/api-reference/api-nav";
import { countLabel, DEFAULT_DOCS_LANG, type DocsLang } from "@/lib/docs-locale";

/** Search strings for the client component (functions can't cross over). */
function searchProps(lang: DocsLang) {
  return {
    locale: lang.locale,
    placeholder: lang.strings.search,
    label: lang.strings.searchLabel,
    noMatches: lang.strings.noMatches,
  };
}

/** One language of the current page, for the switcher (docs i18n PRD D8). */
export type DocsLanguageOption = {
  code: string;
  name: string;
  href: string;
  current: boolean;
};

/** A no-JavaScript language menu: links to this page in each language. */
export function DocsLanguageSwitcher({
  options,
  label,
  theme,
}: {
  options: DocsLanguageOption[];
  label: string;
  theme: ThemeStyle;
}) {
  if (options.length < 2) return null;
  const current = options.find((option) => option.current) ?? options[0]!;
  return (
    <details className="relative">
      <summary
        className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${label}: ${current.name}`}
      >
        <Languages className="h-4 w-4 text-muted-foreground" />
        <Caption theme={theme}>{current.name}</Caption>
      </summary>
      <PageCard theme={theme} className="absolute right-0 z-20 mt-2 min-w-40 shadow-lg">
        <ul className="flex flex-col p-1">
          {options.map((option) => (
            <li key={option.code}>
              <Link
                href={option.href}
                hrefLang={option.code}
                lang={option.code}
                aria-current={option.current ? "page" : undefined}
                className="block rounded-md px-3 py-1.5 hover:bg-muted"
              >
                <Text2
                  theme={theme}
                  component="span"
                  className={option.current ? "font-semibold" : undefined}
                >
                  {option.name}
                </Text2>
              </Link>
            </li>
          ))}
        </ul>
      </PageCard>
    </details>
  );
}

export function Breadcrumb({
  items,
  theme,
}: {
  items: Array<{ label: string; href?: string }>;
  theme: ThemeStyle;
}) {
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1">
      {items.map((item, index) => {
        const last = index === items.length - 1;
        return (
          <span key={`${item.label}-${index}`} className="flex items-center gap-1">
            {index > 0 && (
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
            )}
            {item.href && !last ? (
              <Link href={item.href} className="hover:underline">
                <Caption theme={theme}>{item.label}</Caption>
              </Link>
            ) : (
              <Caption theme={theme}>{item.label}</Caption>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export async function ThemedDocumentationFeed({
  title,
  subtitle,
  collections,
  teamId,
  publicApiBaseUrl,
  lang = DEFAULT_DOCS_LANG,
}: {
  title: string;
  subtitle?: string | null;
  collections: DocsCollection[];
  teamId: string;
  publicApiBaseUrl?: string;
  lang?: DocsLang;
}) {
  const theme = await getTeamThemeStyle(teamId);
  const hasCollections = collections.length > 0;
  return (
    <div className="flex flex-col gap-10">
      <header className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center">
        <Header1 theme={theme}>{title}</Header1>
        <Subheader1 theme={theme} component="span">
          {subtitle || lang.strings.tagline}
        </Subheader1>
        {teamId && publicApiBaseUrl ? (
          <div className="w-full pt-2">
            <DocsSearch
              teamId={teamId}
              publicApiBaseUrl={publicApiBaseUrl}
              {...searchProps(lang)}
            />
          </div>
        ) : null}
      </header>
      {hasCollections ? (
        <div className="grid gap-6 sm:grid-cols-2">
          {collections.map((collection) => {
            const href = collectionHref(collection);
            const preview = collection.items.slice(0, 3);
            const card = (
              <PageCard theme={theme} isLink={Boolean(href)} className="h-full">
                <PageCardContent theme={theme} className="flex h-full flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      {collection.api ? (
                        <Braces className="h-5 w-5" />
                      ) : (
                        <Folder className="h-5 w-5" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <Header4 theme={theme}>{collection.name}</Header4>
                      <Caption theme={theme}>
                        {collection.api
                          ? `${collection.items.length} ${collection.items.length === 1 ? "endpoint" : "endpoints"}`
                          : countLabel(lang.strings, collection.items.length)}
                      </Caption>
                    </div>
                  </div>
                  {preview.length > 0 && (
                    <ul className="flex flex-col gap-1.5">
                      {preview.map((item) => (
                        <li
                          key={item.documentId}
                          className="truncate text-muted-foreground"
                        >
                          {href ? (
                            <Text2 theme={theme}>{item.title ?? item.slug}</Text2>
                          ) : (
                            <Link
                              href={`${collection.base}/${item.slug}`}
                              className="hover:underline"
                            >
                              <Text2 theme={theme}>{item.title ?? item.slug}</Text2>
                            </Link>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </PageCardContent>
              </PageCard>
            );
            return href ? (
              <Link
                key={collection.sectionId ?? "more"}
                href={href}
                className="block h-full"
              >
                {card}
              </Link>
            ) : (
              <div key="more">{card}</div>
            );
          })}
        </div>
      ) : (
        <Text2 theme={theme} className="text-center">
          {lang.strings.noDocs}
        </Text2>
      )}
    </div>
  );
}

export async function ThemedDocCollection({
  collection,
  teamId,
  publicApiBaseUrl,
  lang = DEFAULT_DOCS_LANG,
}: {
  collection: DocsCollection;
  teamId: string;
  publicApiBaseUrl?: string;
  lang?: DocsLang;
}) {
  const theme = await getTeamThemeStyle(teamId);
  return (
    <Section theme={theme}>
      <div className="flex flex-col gap-8">
        <Breadcrumb
          theme={theme}
          items={[
            { label: lang.strings.helpCenter, href: lang.base },
            { label: collection.name },
          ]}
        />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Folder className="h-5 w-5" />
            </span>
            <div>
              <Header1 theme={theme}>{collection.name}</Header1>
              <Caption theme={theme}>
                {countLabel(lang.strings, collection.items.length)}
              </Caption>
            </div>
          </div>
          {teamId && publicApiBaseUrl ? (
            <div className="w-full sm:max-w-sm">
              <DocsSearch
                teamId={teamId}
                publicApiBaseUrl={publicApiBaseUrl}
                size="sm"
                {...searchProps(lang)}
              />
            </div>
          ) : null}
        </div>
        {collection.items.length === 0 ? (
          <Text2 theme={theme}>{lang.strings.noArticles}</Text2>
        ) : (
          <ul className="flex flex-col gap-3">
            {collection.items.map((item) => (
              <li key={item.documentId}>
                <Link href={`${collection.base}/${item.slug}`} className="block">
                  <PageCard theme={theme} isLink>
                    <PageCardContent
                      theme={theme}
                      className="flex items-start justify-between gap-4"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <Header4 theme={theme}>{item.title ?? item.slug}</Header4>
                        {item.excerpt && <Text2 theme={theme}>{item.excerpt}</Text2>}
                      </div>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                    </PageCardContent>
                  </PageCard>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function DocsNavList({
  items,
  currentSlug,
  theme,
  base,
}: {
  items: DocsNavItem[];
  currentSlug: string;
  theme: ThemeStyle;
  base: string;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => {
        const isCurrent = item.slug === currentSlug;
        return (
          <li key={item.documentId}>
            <Link
              href={`${base}/${item.slug}`}
              className={
                isCurrent
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground hover:underline"
              }
              aria-current={isCurrent ? "page" : undefined}
            >
              <Text1 theme={theme} component="span">
                {item.title ?? item.slug}
              </Text1>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The docs sidebar, rendered once: a column on wide layouts and a
 * "Browse articles" toggle above the content on narrow ones. The toggle is a
 * checkbox, so it needs no JavaScript and the sidebar isn't duplicated.
 * `container` follows the theme's container width (API reference pages)
 * instead of the viewport.
 */
export function DocsSidebarFrame({
  theme,
  layout = "viewport",
  children,
  browseLabel = DEFAULT_DOCS_LANG.strings.browse,
}: {
  theme: ThemeStyle;
  layout?: "viewport" | "container";
  children: React.ReactNode;
  browseLabel?: string;
}) {
  const wide = layout === "container";
  return (
    <aside className="min-w-0">
      <input
        id="docs-nav-toggle"
        type="checkbox"
        className={`peer sr-only ${wide ? "@3xl:hidden" : "lg:hidden"}`}
      />
      <label
        htmlFor="docs-nav-toggle"
        className={`inline-flex cursor-pointer rounded-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring ${wide ? "@3xl:hidden" : "lg:hidden"}`}
      >
        <Text2 theme={theme} component="span" className="font-medium">
          {browseLabel}
        </Text2>
      </label>
      <div
        className={
          wide
            ? "mt-4 hidden peer-checked:block @3xl:sticky @3xl:top-24 @3xl:mt-0 @3xl:block @3xl:max-h-[calc(100vh-7rem)] @3xl:overflow-y-auto @3xl:pr-1 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]"
            : "mt-4 hidden peer-checked:block lg:sticky lg:top-24 lg:mt-0 lg:block"
        }
      >
        {children}
      </div>
    </aside>
  );
}

export function DocsSidebar({
  collections,
  currentSlug,
  theme,
  teamId,
  publicApiBaseUrl,
  lang = DEFAULT_DOCS_LANG,
}: {
  collections: DocsCollection[];
  currentSlug: string;
  theme: ThemeStyle;
  teamId: string;
  publicApiBaseUrl?: string;
  lang?: DocsLang;
}) {
  return (
    <nav aria-label="Documentation" className="flex flex-col gap-6">
      <Link href={lang.base} className="flex items-center gap-2 hover:underline">
        <BookOpen className="h-4 w-4" />
        <Text2 theme={theme} className="font-semibold">
          {lang.strings.helpCenter}
        </Text2>
      </Link>
      {collections.map((collection) => {
        return (
          <div key={collection.sectionId ?? "more"} className="flex flex-col gap-2">
            {collectionHref(collection) ? (
              <Link href={collectionHref(collection)!} className="hover:underline">
                <Text2 theme={theme} className="font-semibold">
                  {collection.name}
                </Text2>
              </Link>
            ) : (
              <Text2 theme={theme} className="font-semibold">
                {collection.name}
              </Text2>
            )}
            {collection.api ? (
              <ApiNavGroups
                teamId={teamId}
                publicApiBaseUrl={publicApiBaseUrl}
                landingHref={collection.api.href}
                currentSlug={currentSlug}
                groups={collection.api.groups.map((group) => ({
                  name: group.name,
                  // Only the current group's endpoints ship with the page.
                  items:
                    collection.api!.groups.length === 1 ||
                    group.items.some((item) => item.slug === currentSlug)
                      ? group.items.map((item) => ({
                          slug: item.slug,
                          title: item.title ?? item.slug,
                          method: item.method ?? "get",
                          deprecated: item.deprecated,
                        }))
                      : null,
                }))}
              />
            ) : (
              <div className="border-l border-border pl-3">
                <DocsNavList
                  items={collection.items}
                  currentSlug={currentSlug}
                  theme={theme}
                  base={collection.base}
                />
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

export async function ThemedDocArticle({
  title,
  content,
  featuredImage,
  headings,
  collections,
  currentSlug,
  collection,
  teamId,
  publicApiBaseUrl,
  lang = DEFAULT_DOCS_LANG,
  languages = [],
  notice,
}: {
  title: string | null;
  content: TextEditorContent | null;
  featuredImage?: Record<string, unknown> | null;
  headings: Array<{ id: string; text: string }>;
  collections: DocsCollection[];
  currentSlug: string;
  collection: DocsCollection | null;
  teamId: string;
  publicApiBaseUrl?: string;
  lang?: DocsLang;
  /** This page in each docs language, for the switcher. */
  languages?: DocsLanguageOption[];
  /** E.g. "not available in Français yet" on a fallback page. */
  notice?: string | null;
}) {
  const [theme, siteHosts] = await Promise.all([
    getTeamThemeStyle(teamId),
    getSiteHosts(teamId),
  ]);
  const imageUrl =
    typeof featuredImage?.url === "string"
      ? featuredImage.url
      : typeof featuredImage?.file === "string"
        ? featuredImage.file
        : typeof featuredImage?.src === "string"
          ? featuredImage.src
          : null;
  const imageAlt =
    typeof featuredImage?.alt === "string"
      ? featuredImage.alt
      : typeof featuredImage?.caption === "string"
        ? featuredImage.caption
        : typeof featuredImage?.title === "string"
          ? featuredImage.title
          : "";
  const crumbs = [
    { label: lang.strings.helpCenter, href: lang.base },
    ...(collection
      ? [
          {
            label: collection.name,
            href: collectionHref(collection) ?? undefined,
          },
        ]
      : []),
    { label: title ?? currentSlug },
  ];

  return (
    <Section theme={theme}>
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <Breadcrumb theme={theme} items={crumbs} />
          <div className="flex w-full items-center gap-4 lg:w-auto">
            <DocsLanguageSwitcher
              options={languages}
              label={lang.strings.language}
              theme={theme}
            />
            {teamId && publicApiBaseUrl ? (
              <div className="w-full lg:w-72">
                <DocsSearch
                  teamId={teamId}
                  publicApiBaseUrl={publicApiBaseUrl}
                  size="sm"
                  {...searchProps(lang)}
                />
              </div>
            ) : null}
          </div>
        </div>
        <div className="grid gap-10 lg:grid-cols-[220px_minmax(0,1fr)_200px]">
          <DocsSidebarFrame theme={theme} browseLabel={lang.strings.browse}>
            <DocsSidebar
              collections={collections}
              currentSlug={currentSlug}
              theme={theme}
              teamId={teamId}
              publicApiBaseUrl={publicApiBaseUrl}
              lang={lang}
            />
          </DocsSidebarFrame>
          <article className="flex min-w-0 flex-col gap-8">
            {notice && (
              <PageCard theme={theme} role="note">
                <PageCardContent theme={theme}>
                  <Text2 theme={theme}>{notice}</Text2>
                </PageCardContent>
              </PageCard>
            )}
            {imageUrl && (
              <div className="overflow-hidden rounded-lg">
                <Image
                  src={imageUrl}
                  alt={imageAlt}
                  theme={theme}
                  priority
                  sizes="(min-width: 1024px) 768px, 100vw"
                  className="aspect-[2/1] max-h-[400px] w-full object-cover"
                />
              </div>
            )}
            <Header1 theme={theme}>{title}</Header1>
            {content && (
              <TextRenderer
                json={content}
                theme={theme}
                profile="documentation"
                siteHosts={siteHosts}
              />
            )}
          </article>
          {headings.length > 0 ? (
            <nav aria-label={lang.strings.onThisPage} className="hidden lg:block">
              <div className="sticky top-24 flex flex-col gap-3">
                <Text2 theme={theme} className="font-semibold">
                  {lang.strings.onThisPage}
                </Text2>
                <ul className="flex flex-col gap-2">
                  {headings.map((heading) => (
                    <li key={heading.id}>
                      <a href={`#${heading.id}`}>
                        <Caption theme={theme}>{heading.text}</Caption>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            </nav>
          ) : (
            <div className="hidden lg:block" />
          )}
        </div>
      </div>
    </Section>
  );
}

export type { DocsCollection, DocsNavItem };
