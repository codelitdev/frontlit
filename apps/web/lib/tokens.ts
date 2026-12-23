/** Which team the workspace is currently "in" — forwarded as the
 * `X-Frontlit-Team-Id` header by the BFF proxy so the API can resolve
 * `req.teamId` for this session (see `apps/api/src/auth/require-team.ts`).
 * Not a secret; just a stable selection, re-validated against team
 * membership by the API on every request. */
export const TEAM_ID_COOKIE = "frontlit_team_id";

/** Names the team a request is for, from the browser to the BFF proxy and
 * from there to the API. */
export const TEAM_ID_HEADER = "x-frontlit-team-id";

/** The team this tab is showing. The cookie is shared by every tab, so another
 * tab can change it while this one still shows the old team. */
let tabTeamId: string | null = null;

/** Sends a request to the team this tab is showing. */
export function teamHeaders(): Record<string, string> {
  return tabTeamId ? { [TEAM_ID_HEADER]: tabTeamId } : {};
}

export function getTeamIdFromCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${TEAM_ID_COOKIE}=([^;]+)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

/** Clears a stale team selection (team deleted, or this account isn't/no
 * longer a member of it) so the next request falls back to auto-resolution
 * instead of repeatedly failing against a team this browser can't use. */
export function clearTeamIdCookie(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${TEAM_ID_COOKIE}=; Max-Age=0; path=/`;
}

/** True only for API errors that mean "the caller must pick/has no valid
 * team". A bare 409 is not enough: domain endpoints also use 409 for valid
 * conflicts such as an unprovisioned SendLit integration or a duplicate
 * slug, and those errors must stay on their originating screen. */
export function needsTeamSelection(status: number, error?: string): boolean {
  return (
    (status === 409 && (error === "no_team" || error === "team_required")) ||
    (status === 400 && error === "invalid_team_id") ||
    (status === 403 && error === "not_a_team_member")
  );
}

/** Whether that error means the cookie itself is stale (as opposed to just
 * "no team picked yet") and should be cleared rather than reused. */
export function isStaleTeamSelectionError(error?: string): boolean {
  return error === "invalid_team_id" || error === "not_a_team_member";
}

/** Makes this tab's team the selected one whenever someone returns to the tab,
 * so a reload or a new tab opens the team they were just looking at. */
export function keepTeamCookieInStep(): () => void {
  const update = () => {
    if (document.visibilityState !== "visible") return;
    if (!tabTeamId || getTeamIdFromCookie() === tabTeamId) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${TEAM_ID_COOKIE}=${encodeURIComponent(tabTeamId)}; Max-Age=31536000; path=/; SameSite=Lax${secure}`;
  };
  window.addEventListener("focus", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    window.removeEventListener("focus", update);
    document.removeEventListener("visibilitychange", update);
  };
}

/** Resolves which team this tab should treat as "current": the one it already
 * shows, else the cookie's, if the account still belongs to it. Otherwise its
 * sole team, or `null` if it has none/several and no valid selection. Clears
 * the cookie as a side effect when it's stale. */
export function resolveCurrentTeamId(teams: { teamId: string }[]): string | null {
  if (!teams.some((team) => team.teamId === tabTeamId))
    tabTeamId = resolveSelectedTeamId(teams);
  return tabTeamId;
}

function resolveSelectedTeamId(teams: { teamId: string }[]): string | null {
  const cookieTeamId = getTeamIdFromCookie();
  const cookieIsValid =
    !!cookieTeamId && teams.some((team) => team.teamId === cookieTeamId);
  if (cookieTeamId && !cookieIsValid) {
    clearTeamIdCookie();
  }
  if (cookieIsValid) return cookieTeamId;
  return teams.length === 1 ? teams[0].teamId : null;
}
