import type { PageBuilderLabels } from "@frontlit/page-builder/components";
import {
  canonicalDocsLocale,
  isDocsLocaleSegment,
} from "@frontlit/api-contract/locales";

/**
 * The cookie banner's built-in words per language (docs/cookie-consent.md
 * §10), next to the docs chrome strings (`docs-locale.ts`) and in the same
 * languages. The banner shows the language of the page being rendered; a
 * site owner's own text in that language replaces the title, description
 * and category descriptions. Wording is neutral, and accepting and
 * rejecting carry equal weight.
 */

/** The `PageBuilderLabels` keys the shared consent UI reads. */
export type ConsentLabelKey =
  | "cookieBannerTitle"
  | "cookieBannerDescription"
  | "privacyPolicy"
  | "acceptAll"
  | "rejectAll"
  | "managePreferences"
  | "savePreferences"
  | "cookiePreferencesTitle"
  | "cookiePreferencesDescription"
  | "alwaysActive"
  | "servicesUsed"
  | "categoryNecessary"
  | "categoryNecessaryDescription"
  | "categoryPreferences"
  | "categoryPreferencesDescription"
  | "categoryAnalytics"
  | "categoryAnalyticsDescription"
  | "categoryMarketing"
  | "categoryMarketingDescription"
  | "close";

export type ConsentLabels = Pick<PageBuilderLabels, ConsentLabelKey>;

/** The site's own words around the banner. */
export interface SiteConsentStrings {
  /** The consent cookie's line in the Necessary category. */
  consentCookie: string;
  /** The chat widget's device storage, in the Necessary category. */
  chatStorageName: string;
  chatStorage: string;
  /** The footer link that reopens the preferences. */
  cookieSettings: string;
  /** The footer column the link goes in when the footer has none. */
  legal: string;
}

export type ConsentStrings = { labels: ConsentLabels; site: SiteConsentStrings };

const STRINGS: Record<string, ConsentStrings> = {
  en: {
    labels: {
      cookieBannerTitle: "We use cookies",
      cookieBannerDescription:
        "We use cookies and similar technologies to run this site and, with your consent, to remember your preferences, measure traffic and show relevant ads. You can change your choice at any time.",
      privacyPolicy: "Privacy policy",
      acceptAll: "Accept all",
      rejectAll: "Reject all",
      managePreferences: "Manage preferences",
      savePreferences: "Save preferences",
      cookiePreferencesTitle: "Cookie preferences",
      cookiePreferencesDescription:
        "Choose which cookies we may use. Necessary cookies are always on because the site needs them to work.",
      alwaysActive: "Always active",
      servicesUsed: (services) => `Services used: ${services}`,
      categoryNecessary: "Necessary",
      categoryNecessaryDescription:
        "Needed for the site to work, for example to keep you signed in. They can't be turned off.",
      categoryPreferences: "Preferences",
      categoryPreferencesDescription:
        "Remember choices you make, such as your language or region, and add features like chat.",
      categoryAnalytics: "Analytics",
      categoryAnalyticsDescription:
        "Help us understand how visitors use the site, so we can improve it.",
      categoryMarketing: "Marketing",
      categoryMarketingDescription:
        "Used by advertising partners to show you relevant ads and measure campaigns.",
      close: "Close",
    },
    site: {
      consentCookie: "Remembers your cookie choices.",
      chatStorageName: "Chat (local storage)",
      chatStorage: "Remembers a chat you started, so you can continue it.",
      cookieSettings: "Cookie settings",
      legal: "Legal",
    },
  },
  fr: {
    labels: {
      cookieBannerTitle: "Nous utilisons des cookies",
      cookieBannerDescription:
        "Nous utilisons des cookies et des technologies similaires pour faire fonctionner ce site et, avec votre consentement, pour mémoriser vos préférences, mesurer l'audience et afficher des publicités pertinentes. Vous pouvez modifier votre choix à tout moment.",
      privacyPolicy: "Politique de confidentialité",
      acceptAll: "Tout accepter",
      rejectAll: "Tout refuser",
      managePreferences: "Gérer les préférences",
      savePreferences: "Enregistrer les préférences",
      cookiePreferencesTitle: "Préférences en matière de cookies",
      cookiePreferencesDescription:
        "Choisissez les cookies que nous pouvons utiliser. Les cookies nécessaires sont toujours actifs, car le site en a besoin pour fonctionner.",
      alwaysActive: "Toujours actifs",
      servicesUsed: (services) => `Services utilisés : ${services}`,
      categoryNecessary: "Nécessaires",
      categoryNecessaryDescription:
        "Indispensables au fonctionnement du site, par exemple pour rester connecté. Ils ne peuvent pas être désactivés.",
      categoryPreferences: "Préférences",
      categoryPreferencesDescription:
        "Mémorisent vos choix, comme votre langue ou votre région, et ajoutent des fonctionnalités comme le chat.",
      categoryAnalytics: "Statistiques",
      categoryAnalyticsDescription:
        "Nous aident à comprendre comment les visiteurs utilisent le site, afin de l'améliorer.",
      categoryMarketing: "Marketing",
      categoryMarketingDescription:
        "Utilisés par nos partenaires publicitaires pour vous montrer des publicités pertinentes et mesurer leurs campagnes.",
      close: "Fermer",
    },
    site: {
      consentCookie: "Mémorise vos choix en matière de cookies.",
      chatStorageName: "Chat (stockage local)",
      chatStorage:
        "Mémorise une conversation que vous avez commencée, pour la reprendre plus tard.",
      cookieSettings: "Paramètres des cookies",
      legal: "Mentions légales",
    },
  },
  de: {
    labels: {
      cookieBannerTitle: "Wir verwenden Cookies",
      cookieBannerDescription:
        "Wir verwenden Cookies und ähnliche Technologien, um diese Website zu betreiben und – mit Ihrer Einwilligung – Ihre Einstellungen zu speichern, die Nutzung zu messen und relevante Werbung anzuzeigen. Sie können Ihre Auswahl jederzeit ändern.",
      privacyPolicy: "Datenschutzerklärung",
      acceptAll: "Alle akzeptieren",
      rejectAll: "Alle ablehnen",
      managePreferences: "Einstellungen verwalten",
      savePreferences: "Einstellungen speichern",
      cookiePreferencesTitle: "Cookie-Einstellungen",
      cookiePreferencesDescription:
        "Wählen Sie, welche Cookies wir verwenden dürfen. Notwendige Cookies sind immer aktiv, weil die Website sie zum Funktionieren braucht.",
      alwaysActive: "Immer aktiv",
      servicesUsed: (services) => `Verwendete Dienste: ${services}`,
      categoryNecessary: "Notwendig",
      categoryNecessaryDescription:
        "Für den Betrieb der Website erforderlich, zum Beispiel, damit Sie angemeldet bleiben. Sie können nicht deaktiviert werden.",
      categoryPreferences: "Präferenzen",
      categoryPreferencesDescription:
        "Speichern Ihre Auswahl, etwa Sprache oder Region, und ermöglichen Funktionen wie den Chat.",
      categoryAnalytics: "Statistik",
      categoryAnalyticsDescription:
        "Helfen uns zu verstehen, wie Besucher die Website nutzen, damit wir sie verbessern können.",
      categoryMarketing: "Marketing",
      categoryMarketingDescription:
        "Werden von Werbepartnern genutzt, um Ihnen relevante Werbung zu zeigen und Kampagnen zu messen.",
      close: "Schließen",
    },
    site: {
      consentCookie: "Speichert Ihre Cookie-Auswahl.",
      chatStorageName: "Chat (lokaler Speicher)",
      chatStorage: "Speichert einen begonnenen Chat, damit Sie ihn fortsetzen können.",
      cookieSettings: "Cookie-Einstellungen",
      legal: "Rechtliches",
    },
  },
  es: {
    labels: {
      cookieBannerTitle: "Usamos cookies",
      cookieBannerDescription:
        "Usamos cookies y tecnologías similares para que este sitio funcione y, con tu consentimiento, para recordar tus preferencias, medir el tráfico y mostrarte anuncios relevantes. Puedes cambiar tu elección en cualquier momento.",
      privacyPolicy: "Política de privacidad",
      acceptAll: "Aceptar todas",
      rejectAll: "Rechazar todas",
      managePreferences: "Gestionar preferencias",
      savePreferences: "Guardar preferencias",
      cookiePreferencesTitle: "Preferencias de cookies",
      cookiePreferencesDescription:
        "Elige qué cookies podemos usar. Las cookies necesarias están siempre activas porque el sitio las necesita para funcionar.",
      alwaysActive: "Siempre activas",
      servicesUsed: (services) => `Servicios utilizados: ${services}`,
      categoryNecessary: "Necesarias",
      categoryNecessaryDescription:
        "Imprescindibles para que el sitio funcione, por ejemplo para mantener tu sesión iniciada. No se pueden desactivar.",
      categoryPreferences: "Preferencias",
      categoryPreferencesDescription:
        "Recuerdan lo que eliges, como tu idioma o región, y añaden funciones como el chat.",
      categoryAnalytics: "Analíticas",
      categoryAnalyticsDescription:
        "Nos ayudan a entender cómo usan el sitio los visitantes para poder mejorarlo.",
      categoryMarketing: "Marketing",
      categoryMarketingDescription:
        "Las usan nuestros socios publicitarios para mostrarte anuncios relevantes y medir sus campañas.",
      close: "Cerrar",
    },
    site: {
      consentCookie: "Recuerda tus preferencias de cookies.",
      chatStorageName: "Chat (almacenamiento local)",
      chatStorage:
        "Recuerda una conversación que hayas iniciado para que puedas continuarla.",
      cookieSettings: "Configuración de cookies",
      legal: "Legal",
    },
  },
  "pt-BR": {
    labels: {
      cookieBannerTitle: "Usamos cookies",
      cookieBannerDescription:
        "Usamos cookies e tecnologias semelhantes para fazer este site funcionar e, com o seu consentimento, para lembrar suas preferências, medir o tráfego e mostrar anúncios relevantes. Você pode mudar sua escolha a qualquer momento.",
      privacyPolicy: "Política de privacidade",
      acceptAll: "Aceitar todos",
      rejectAll: "Rejeitar todos",
      managePreferences: "Gerenciar preferências",
      savePreferences: "Salvar preferências",
      cookiePreferencesTitle: "Preferências de cookies",
      cookiePreferencesDescription:
        "Escolha quais cookies podemos usar. Os cookies necessários estão sempre ativos porque o site precisa deles para funcionar.",
      alwaysActive: "Sempre ativos",
      servicesUsed: (services) => `Serviços utilizados: ${services}`,
      categoryNecessary: "Necessários",
      categoryNecessaryDescription:
        "Essenciais para o funcionamento do site, por exemplo para manter você conectado. Não podem ser desativados.",
      categoryPreferences: "Preferências",
      categoryPreferencesDescription:
        "Lembram escolhas que você faz, como idioma ou região, e adicionam recursos como o chat.",
      categoryAnalytics: "Análise",
      categoryAnalyticsDescription:
        "Ajudam a entender como os visitantes usam o site, para que possamos melhorá-lo.",
      categoryMarketing: "Marketing",
      categoryMarketingDescription:
        "Usados por parceiros de publicidade para mostrar anúncios relevantes e medir campanhas.",
      close: "Fechar",
    },
    site: {
      consentCookie: "Lembra suas escolhas de cookies.",
      chatStorageName: "Chat (armazenamento local)",
      chatStorage:
        "Lembra uma conversa que você começou, para que você possa continuá-la.",
      cookieSettings: "Configurações de cookies",
      legal: "Legal",
    },
  },
  ja: {
    labels: {
      cookieBannerTitle: "Cookieの使用について",
      cookieBannerDescription:
        "当サイトでは、サイトの運営のためにCookieおよび類似の技術を使用しています。また、お客様の同意がある場合に限り、設定の保存、アクセス解析、関連性の高い広告の表示にも使用します。選択内容はいつでも変更できます。",
      privacyPolicy: "プライバシーポリシー",
      acceptAll: "すべて許可",
      rejectAll: "すべて拒否",
      managePreferences: "設定を管理",
      savePreferences: "設定を保存",
      cookiePreferencesTitle: "Cookieの設定",
      cookiePreferencesDescription:
        "使用を許可するCookieを選択してください。必須のCookieはサイトの動作に必要なため、常に有効です。",
      alwaysActive: "常に有効",
      servicesUsed: (services) => `使用しているサービス：${services}`,
      categoryNecessary: "必須",
      categoryNecessaryDescription:
        "ログイン状態の維持など、サイトの動作に必要です。無効にすることはできません。",
      categoryPreferences: "機能",
      categoryPreferencesDescription:
        "言語や地域などの選択内容を記憶し、チャットなどの機能を提供します。",
      categoryAnalytics: "分析",
      categoryAnalyticsDescription:
        "訪問者がサイトをどのように利用しているかを把握し、サイトの改善に役立てます。",
      categoryMarketing: "マーケティング",
      categoryMarketingDescription:
        "広告パートナーが、関連性の高い広告の表示やキャンペーンの効果測定に使用します。",
      close: "閉じる",
    },
    site: {
      consentCookie: "Cookieに関する選択内容を記憶します。",
      chatStorageName: "チャット（ローカルストレージ）",
      chatStorage: "開始したチャットを記憶し、続きから再開できるようにします。",
      cookieSettings: "Cookieの設定",
      legal: "法的情報",
    },
  },
  "zh-CN": {
    labels: {
      cookieBannerTitle: "我们使用 Cookie",
      cookieBannerDescription:
        "我们使用 Cookie 和类似技术来运行本网站，并在征得您同意后，用于记住您的偏好、统计访问量和展示相关广告。您可以随时更改您的选择。",
      privacyPolicy: "隐私政策",
      acceptAll: "全部接受",
      rejectAll: "全部拒绝",
      managePreferences: "管理偏好设置",
      savePreferences: "保存偏好设置",
      cookiePreferencesTitle: "Cookie 偏好设置",
      cookiePreferencesDescription:
        "选择我们可以使用的 Cookie。必要 Cookie 始终启用，因为网站需要它们才能正常运行。",
      alwaysActive: "始终启用",
      servicesUsed: (services) => `使用的服务：${services}`,
      categoryNecessary: "必要",
      categoryNecessaryDescription:
        "网站正常运行所必需，例如保持您的登录状态。无法关闭。",
      categoryPreferences: "偏好",
      categoryPreferencesDescription:
        "记住您的选择（例如语言或地区），并提供聊天等功能。",
      categoryAnalytics: "统计分析",
      categoryAnalyticsDescription: "帮助我们了解访客如何使用本网站，以便加以改进。",
      categoryMarketing: "营销",
      categoryMarketingDescription:
        "供广告合作伙伴用于向您展示相关广告并衡量广告活动效果。",
      close: "关闭",
    },
    site: {
      consentCookie: "记住您的 Cookie 选择。",
      chatStorageName: "聊天（本地存储）",
      chatStorage: "记住您发起的对话，以便您继续。",
      cookieSettings: "Cookie 设置",
      legal: "法律信息",
    },
  },
};

/** The banner's words in `locale` (any accepted spelling); English for a
 * language we don't have. */
export function consentStrings(locale: string | null | undefined): ConsentStrings {
  const code = canonicalDocsLocale(locale);
  return (code && STRINGS[code]) || STRINGS.en!;
}

/** The languages with built-in banner words. */
export const CONSENT_LOCALES = Object.keys(STRINGS);

/**
 * The language of the page at `pathname` (as the browser shows it):
 * `/<locale>/…` for one of the site's translation languages, else the
 * default language. Mirrors the proxy and the page routes (pages i18n PRD
 * P4): an unknown or wrongly cased prefix is redirected to the default URL.
 * An internal `/sites/<teamId>[/localized]` prefix is ignored.
 */
export function pageLocale(
  pathname: string | null | undefined,
  languages: { defaultLocale?: string | null; locales?: string[] | null },
): string {
  const defaultLocale = languages.defaultLocale || "en";
  let segments = (pathname ?? "").split("/").filter(Boolean);
  if (segments[0] === "sites") {
    segments = segments.slice(2);
    if (segments[0] === "localized") segments = segments.slice(1);
  }
  const segment = segments[0];
  // Only exact lowercase codes are language prefixes, as in the proxy.
  if (!segment || !isDocsLocaleSegment(segment)) return defaultLocale;
  const locale = canonicalDocsLocale(segment);
  return locale && locale !== defaultLocale && languages.locales?.includes(locale)
    ? locale
    : defaultLocale;
}
