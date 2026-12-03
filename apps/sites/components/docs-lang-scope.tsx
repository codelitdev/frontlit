import { DocumentLang } from "@/components/document-lang";

/**
 * Marks docs content with its language (docs i18n PRD D8). The root layout
 * is shared by every route and can't see the locale segment, so
 * `DocumentLang` sets `<html lang>` once the page runs; the wrapper's `lang`
 * covers the content before that.
 */
export function DocsLangScope({
  lang,
  children,
}: {
  lang: string;
  children: React.ReactNode;
}) {
  return (
    <div lang={lang} className="contents">
      <DocumentLang lang={lang} />
      {children}
    </div>
  );
}
