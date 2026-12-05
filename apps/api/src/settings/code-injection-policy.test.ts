import { describe, expect, it, vi } from "vitest";
import type { ServerContext } from "@modelcontextprotocol/server";

vi.mock("../db/client", () => ({ db: {}, pool: {} }));
vi.mock("../auth/better-auth", () => ({
  authBaseUrl: "http://localhost:4000",
  mcpResourceUrl: "http://localhost:4000/mcp",
  webClientUrl: "http://localhost:3000",
}));

import {
  getRestOperationPolicy,
  settingsUpdateOperation,
} from "../auth/operation-policy";
import { evaluatePolicy, type AuthzContext } from "../auth/authorize";
import {
  authorizeMcpTool,
  MCP_SCOPES,
  UNTRUSTED_CONTENT_MCP_TOOLS,
} from "../mcp/policy";

const OWNER_ONLY = [
  { codeInjectionHead: "<script></script>" },
  { codeInjectionBody: null },
  { codeInjectionHeadCategories: ["necessary"] },
  { codeInjectionBodyCategories: ["analytics"] },
  { cookieConsent: { enabled: false } },
  { cookieConsent: { title: "Cookies" } },
  { cookieConsent: { localized: { fr: { title: "Témoins" } } } },
];

function context(
  isOwner: boolean,
  scopes: string[] = [MCP_SCOPES.settingsWrite],
): ServerContext {
  return {
    mcpReq: {},
    http: {
      authInfo: {
        token: "oauth-token",
        clientId: "client-1",
        scopes,
        extra: {
          authKind: "oauth",
          teamId: "team-1",
          account: { id: "account-1" },
          isOwner,
          permissions: ["settings:read", "settings:write"],
        },
      },
    },
  } as unknown as ServerContext;
}

describe("code injection and cookie banner settings are owner-only", () => {
  it("routes REST updates of code, its categories or the banner to the owner operation", () => {
    for (const body of OWNER_ONLY) {
      expect(settingsUpdateOperation(body)).toBe("settings.updateCodeInjection");
    }
    expect(settingsUpdateOperation({})).toBe("settings.update");
    expect(settingsUpdateOperation({ title: "Acme" } as never)).toBe("settings.update");
  });

  it("requires the owner for the same fields through update_team_settings", () => {
    for (const args of OWNER_ONLY) {
      expect(
        authorizeMcpTool("update_team_settings", context(false), args),
      ).toMatchObject({ isError: true });
      expect(authorizeMcpTool("update_team_settings", context(true), args)).toBeNull();
    }
    expect(
      authorizeMcpTool("update_team_settings", context(false), { title: "Acme" }),
    ).toBeNull();
  });
});

describe("the consent log is owner-only", () => {
  const rest = (isOwner: boolean): AuthzContext => ({
    authKind: "session",
    teamId: "team-1",
    accountId: "account-1",
    membershipId: "member-1",
    isOwner,
    permissions: ["settings:read", "settings:write"],
    scopes: [],
    audiences: [],
  });

  it("over REST", () => {
    const policy = getRestOperationPolicy("settings.listCookieConsents")!;
    expect(policy).toMatchObject({
      human: { kind: "owner" },
      oauthScope: "settings:read",
    });
    expect(evaluatePolicy(policy, rest(false))).toMatchObject({ status: 403 });
    expect(evaluatePolicy(policy, rest(true))).toBeNull();
  });

  it("over MCP, with visitor-written text flagged", () => {
    const read = [MCP_SCOPES.settingsRead];
    expect(
      authorizeMcpTool("list_cookie_consents", context(false, read), {}),
    ).toMatchObject({ isError: true });
    expect(
      authorizeMcpTool("list_cookie_consents", context(true, read), {}),
    ).toBeNull();
    // An owner still needs the settings:read scope.
    expect(
      authorizeMcpTool(
        "list_cookie_consents",
        context(true, [MCP_SCOPES.settingsWrite]),
        {},
      ),
    ).toMatchObject({ isError: true });
    expect(UNTRUSTED_CONTENT_MCP_TOOLS.has("list_cookie_consents")).toBe(true);
  });
});
