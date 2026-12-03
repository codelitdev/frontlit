import {
  canonicalDocsLocale,
  docsLocaleName,
  docsLocaleSegment,
} from "@frontlit/api-contract";

/**
 * FrontLit's own docs chrome strings per language (docs i18n PRD D8). Teams
 * write their content; these are the words around it.
 */
export interface DocsStrings {
  helpCenter: string;
  tagline: string;
  onThisPage: string;
  more: string;
  browse: string;
  search: string;
  searchLabel: string;
  noMatches: string;
  noDocs: string;
  noArticles: string;
  article: string;
  articles: string;
  language: string;
  notTranslated: (name: string) => string;
}

const STRINGS: Record<string, DocsStrings> = {
  en: {
    helpCenter: "Help Center",
    tagline: "Advice and answers from the team.",
    onThisPage: "On this page",
    more: "More",
    browse: "Browse articles",
    search: "Search for articles…",
    searchLabel: "Search documentation",
    noMatches: "No matching articles.",
    noDocs: "No documentation published yet.",
    noArticles: "No articles in this collection yet.",
    article: "article",
    articles: "articles",
    language: "Language",
    notTranslated: (name: string) => `This page is not available in ${name} yet.`,
  },
  fr: {
    helpCenter: "Centre d'aide",
    tagline: "Conseils et réponses de l'équipe.",
    onThisPage: "Sur cette page",
    more: "Plus",
    browse: "Parcourir les articles",
    search: "Rechercher des articles…",
    searchLabel: "Rechercher dans la documentation",
    noMatches: "Aucun article correspondant.",
    noDocs: "Aucune documentation publiée pour le moment.",
    noArticles: "Aucun article dans cette collection pour le moment.",
    article: "article",
    articles: "articles",
    language: "Langue",
    notTranslated: (name: string) =>
      `Cette page n'est pas encore disponible en ${name}.`,
  },
  de: {
    helpCenter: "Hilfe-Center",
    tagline: "Tipps und Antworten vom Team.",
    onThisPage: "Auf dieser Seite",
    more: "Mehr",
    browse: "Artikel durchsuchen",
    search: "Artikel suchen…",
    searchLabel: "Dokumentation durchsuchen",
    noMatches: "Keine passenden Artikel.",
    noDocs: "Noch keine Dokumentation veröffentlicht.",
    noArticles: "Noch keine Artikel in dieser Sammlung.",
    article: "Artikel",
    articles: "Artikel",
    language: "Sprache",
    notTranslated: (name: string) =>
      `Diese Seite ist noch nicht auf ${name} verfügbar.`,
  },
  es: {
    helpCenter: "Centro de ayuda",
    tagline: "Consejos y respuestas del equipo.",
    onThisPage: "En esta página",
    more: "Más",
    browse: "Ver artículos",
    search: "Buscar artículos…",
    searchLabel: "Buscar en la documentación",
    noMatches: "No hay artículos que coincidan.",
    noDocs: "Aún no hay documentación publicada.",
    noArticles: "Aún no hay artículos en esta colección.",
    article: "artículo",
    articles: "artículos",
    language: "Idioma",
    notTranslated: (name: string) => `Esta página aún no está disponible en ${name}.`,
  },
  "pt-BR": {
    helpCenter: "Central de ajuda",
    tagline: "Dicas e respostas da equipe.",
    onThisPage: "Nesta página",
    more: "Mais",
    browse: "Ver artigos",
    search: "Pesquisar artigos…",
    searchLabel: "Pesquisar na documentação",
    noMatches: "Nenhum artigo encontrado.",
    noDocs: "Nenhuma documentação publicada ainda.",
    noArticles: "Nenhum artigo nesta coleção ainda.",
    article: "artigo",
    articles: "artigos",
    language: "Idioma",
    notTranslated: (name: string) =>
      `Esta página ainda não está disponível em ${name}.`,
  },
  ja: {
    helpCenter: "ヘルプセンター",
    tagline: "チームからのヒントと回答。",
    onThisPage: "このページの内容",
    more: "その他",
    browse: "記事を見る",
    search: "記事を検索…",
    searchLabel: "ドキュメントを検索",
    noMatches: "一致する記事はありません。",
    noDocs: "公開されたドキュメントはまだありません。",
    noArticles: "このコレクションにはまだ記事がありません。",
    article: "件の記事",
    articles: "件の記事",
    language: "言語",
    notTranslated: (name: string) => `このページはまだ${name}で利用できません。`,
  },
  "zh-CN": {
    helpCenter: "帮助中心",
    tagline: "来自团队的建议和解答。",
    onThisPage: "本页内容",
    more: "更多",
    browse: "浏览文章",
    search: "搜索文章…",
    searchLabel: "搜索文档",
    noMatches: "没有匹配的文章。",
    noDocs: "尚未发布文档。",
    noArticles: "此合集中还没有文章。",
    article: "篇文章",
    articles: "篇文章",
    language: "语言",
    notTranslated: (name: string) => `此页面尚无${name}版本。`,
  },
};

/** Where a docs page lives: its language, URL prefix and chrome strings. */
export interface DocsLang {
  /** A translation locale; null for the team's default language. */
  locale: string | null;
  /** The `lang` attribute value. */
  lang: string;
  /** `/docs` or `/fr/docs`. */
  base: string;
  strings: DocsStrings;
}

export function docsLang(
  locale: string | null | undefined,
  defaultLocale = "en",
): DocsLang {
  const code = (locale && canonicalDocsLocale(locale)) || null;
  const shown = code ?? (canonicalDocsLocale(defaultLocale) || "en");
  return {
    locale: code,
    lang: shown,
    base: code ? `/${docsLocaleSegment(code)}/docs` : "/docs",
    strings: STRINGS[shown] ?? STRINGS.en!,
  };
}

export const DEFAULT_DOCS_LANG = docsLang(null);

export function countLabel(strings: DocsStrings, count: number) {
  return `${count} ${count === 1 ? strings.article : strings.articles}`;
}

/** Docs route of a page in a language: `/docs/x`, `/fr/docs/x`. */
export function docsPath(locale: string | null, defaultLocale: string, slug: string) {
  return !locale || locale === defaultLocale
    ? `/docs/${slug}`
    : `/${docsLocaleSegment(locale)}/docs/${slug}`;
}

export { docsLocaleName };
