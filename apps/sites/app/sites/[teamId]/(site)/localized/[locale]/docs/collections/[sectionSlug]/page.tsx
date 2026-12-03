// `/<locale>/docs/collections/<section>` (docs i18n PRD D3).
import { BUILD_TEAM_ID } from "@/lib/api";
export {
  default,
  generateMetadata,
} from "../../../../../docs/collections/[sectionSlug]/page";

export function generateStaticParams() {
  return [{ locale: "fr", sectionSlug: BUILD_TEAM_ID }];
}
