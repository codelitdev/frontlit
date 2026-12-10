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
  copyPage: string;
  copied: string;
  pageActions: string;
  copyPageHint: string;
  viewMarkdown: string;
  viewMarkdownHint: string;
  openIn: (name: string) => string;
  askHint: string;
  askAbout: (url: string) => string;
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
    copyPage: "Copy page",
    copied: "Copied",
    pageActions: "More page actions",
    copyPageHint: "Copy page as Markdown for LLMs",
    viewMarkdown: "View as Markdown",
    viewMarkdownHint: "View this page as plain text",
    openIn: (name: string) => `Open in ${name}`,
    askHint: "Ask questions about this page",
    askAbout: (url: string) => `Read ${url} and help me with questions about it.`,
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
    copyPage: "Copier la page",
    copied: "Copié",
    pageActions: "Autres actions",
    copyPageHint: "Copier la page en Markdown pour les LLM",
    viewMarkdown: "Voir en Markdown",
    viewMarkdownHint: "Voir cette page en texte brut",
    openIn: (name: string) => `Ouvrir dans ${name}`,
    askHint: "Poser des questions sur cette page",
    askAbout: (url: string) =>
      `Lis ${url} et aide-moi à répondre à mes questions à ce sujet.`,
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
    copyPage: "Seite kopieren",
    copied: "Kopiert",
    pageActions: "Weitere Aktionen",
    copyPageHint: "Seite als Markdown für LLMs kopieren",
    viewMarkdown: "Als Markdown anzeigen",
    viewMarkdownHint: "Diese Seite als reinen Text anzeigen",
    openIn: (name: string) => `In ${name} öffnen`,
    askHint: "Fragen zu dieser Seite stellen",
    askAbout: (url: string) => `Lies ${url} und hilf mir bei Fragen dazu.`,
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
    copyPage: "Copiar página",
    copied: "Copiado",
    pageActions: "Más acciones",
    copyPageHint: "Copiar la página como Markdown para LLM",
    viewMarkdown: "Ver como Markdown",
    viewMarkdownHint: "Ver esta página como texto plano",
    openIn: (name: string) => `Abrir en ${name}`,
    askHint: "Hacer preguntas sobre esta página",
    askAbout: (url: string) => `Lee ${url} y ayúdame con mis preguntas al respecto.`,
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
    copyPage: "Copiar página",
    copied: "Copiado",
    pageActions: "Mais ações",
    copyPageHint: "Copiar a página como Markdown para LLMs",
    viewMarkdown: "Ver como Markdown",
    viewMarkdownHint: "Ver esta página como texto simples",
    openIn: (name: string) => `Abrir no ${name}`,
    askHint: "Fazer perguntas sobre esta página",
    askAbout: (url: string) => `Leia ${url} e me ajude com perguntas sobre ela.`,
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
    copyPage: "ページをコピー",
    copied: "コピーしました",
    pageActions: "その他の操作",
    copyPageHint: "LLM 向けに Markdown としてコピー",
    viewMarkdown: "Markdown で表示",
    viewMarkdownHint: "このページをプレーンテキストで表示",
    openIn: (name: string) => `${name} で開く`,
    askHint: "このページについて質問する",
    askAbout: (url: string) => `${url} を読んで、内容についての質問に答えてください。`,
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
    copyPage: "复制页面",
    copied: "已复制",
    pageActions: "更多操作",
    copyPageHint: "将页面复制为 Markdown，供 LLM 使用",
    viewMarkdown: "以 Markdown 查看",
    viewMarkdownHint: "以纯文本查看此页面",
    openIn: (name: string) => `在 ${name} 中打开`,
    askHint: "就此页面提问",
    askAbout: (url: string) => `阅读 ${url}，并帮我解答相关问题。`,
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
