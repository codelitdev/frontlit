import { cookies } from "next/headers";
import { API_URL } from "./config";

/** `unavailable` means the API could not answer (rate limited, failing or
 * unreachable), which says nothing about whether the person is signed in. */
export type ServerSession = "signed-in" | "signed-out" | "unavailable";

/** Better Auth's session cookie. The API names it in
 * `apps/api/src/auth/cookie-options.ts`: `__Secure-` when shared across
 * subdomains, `__Host-` on a single https host, no prefix over http. */
const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-|__Host-)?frontlit\.session_token=[^;\s]/;

/** Whether the request carries a session cookie at all. Only the API can say
 * whether that session is valid. */
export function hasSessionCookie(cookieHeader: string): boolean {
  return SESSION_COOKIE.test(cookieHeader);
}

function hasUser(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    Boolean((body as { user?: unknown }).user)
  );
}

export async function getServerSession(
  cookieHeaderOverride?: string,
): Promise<ServerSession> {
  const cookieHeader = cookieHeaderOverride ?? (await cookies()).toString();
  if (!hasSessionCookie(cookieHeader)) return "signed-out";

  try {
    const response = await fetch(`${API_URL}/api/auth/get-session`, {
      headers: { Cookie: cookieHeader },
      cache: "no-store",
    });
    if (!response.ok) return "unavailable";
    return hasUser(await response.json()) ? "signed-in" : "signed-out";
  } catch {
    return "unavailable";
  }
}
