// `/<locale>/docs/<slug>` (docs i18n PRD D3): the proxy rewrites here and
// the docs page reads `locale` from its params.
import { BUILD_TEAM_ID } from "@/lib/api";
export { default, generateMetadata } from "../../../../docs/[...slug]/page";

export function generateStaticParams() {
  return [{ locale: "fr", slug: [BUILD_TEAM_ID] }];
}
