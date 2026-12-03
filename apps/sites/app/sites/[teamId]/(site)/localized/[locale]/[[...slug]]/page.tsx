// `/<locale>/<slug>` (pages i18n PRD P4): the proxy rewrites here and the
// page reads `locale` from its params.
export { default, generateMetadata } from "../../../[[...slug]]/page";

export function generateStaticParams() {
  return [{ locale: "fr", slug: [] }];
}
