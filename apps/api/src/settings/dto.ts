import type { teamSettings } from "../db/schema";
import { omitInternal, serializeDates } from "../utils/public";
import { codeSnippetsDto } from "./code-snippets";
import { cookieConsentSettingsDto } from "./cookie-consent";

type TeamSettingsRow = typeof teamSettings.$inferSelect;

/** The team settings the REST API and MCP return: internal columns
 * dropped, the cookie banner grouped under `cookieConsent`. */
export function toTeamSettingsDto(row: TeamSettingsRow) {
  const {
    cookieConsentEnabled: _enabled,
    cookieBanner: _banner,
    cookieBannerLocalized: _localized,
    cookieConsentRevision: _revision,
    ...rest
  } = omitInternal(
    row,
    "teamId",
    "draftSharedWidgets",
    "draftLocalizedWidgets",
    "activeReleaseId",
  );
  return serializeDates({
    ...rest,
    codeSnippets: codeSnippetsDto(row.codeSnippets),
    cookieConsent: cookieConsentSettingsDto(row),
  });
}
