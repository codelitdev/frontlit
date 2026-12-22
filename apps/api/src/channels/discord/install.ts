import { createHmac, timingSafeEqual } from "node:crypto";
import { webClientUrl } from "../../auth/better-auth";
import type { DiscordConfig } from "./api";
import { BOT_PERMISSIONS } from "./permissions";

const STATE_TTL_MS = 60 * 60 * 1000;

/** The page in the dashboard that Discord returns to. */
export function discordRedirectUri() {
  return `${webClientUrl.replace(/\/$/, "")}/settings/channels/discord`;
}

/** Whose request it is. The person who comes back must be the one who left,
 * or someone could get another team's owner to approve a link of theirs. */
type Installer = { teamId: string; accountId: string };

function sign(payload: string) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(`discord-install:${payload}`)
    .digest("base64url");
}

function createState({ teamId, accountId }: Installer) {
  const payload = Buffer.from(
    JSON.stringify([teamId, accountId, Date.now() + STATE_TTL_MS]),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function isValidState(state: string, { teamId, accountId }: Installer): boolean {
  const [payload, signature = ""] = state.split(".");
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return false;
  const [team, account, expiresAt] = JSON.parse(
    Buffer.from(payload, "base64url").toString(),
  );
  return team === teamId && account === accountId && expiresAt > Date.now();
}

export function discordInstallUrl(config: DiscordConfig, installer: Installer) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    scope: "bot",
    permissions: String(BOT_PERMISSIONS),
    redirect_uri: discordRedirectUri(),
    state: createState(installer),
  }).toString();
  return url.toString();
}

/** The server the bot was just added to. It comes from Discord, not from the
 * address the browser returned with, so nobody can claim another server. */
export async function exchangeDiscordCode(
  config: DiscordConfig,
  code: string,
): Promise<{ id: string; name: string } | null> {
  const response = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: discordRedirectUri(),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 400) return null; // Used or expired.
  if (!response.ok) throw new Error(`Discord sign-in failed: ${response.status}`);
  const { guild } = (await response.json()) as {
    guild?: { id: string; name: string };
  };
  return guild ? { id: guild.id, name: guild.name } : null;
}
