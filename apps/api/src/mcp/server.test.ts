import { afterEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  select: vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({ limit: vi.fn(async () => []) })),
    })),
  })),
  insert: vi.fn(() => ({
    values: vi.fn(() => ({ returning: vi.fn(async () => [{}]) })),
  })),
}));

vi.mock("../db/client", () => ({ db: dbMock, pool: {} }));

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  createMcpHandler,
  type AuthInfo,
  type McpHttpHandler,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { buildMcpServer } from "./server";
import {
  authorizeMcpTool,
  isAccountOnlyMcpTool,
  listMcpToolPolicies,
  MCP_SCOPES,
} from "./policy";
import { jsonResult } from "./tools/responses";

const endpoint = new URL("http://frontlit.test/mcp");
const apiKeyAuth: AuthInfo = {
  token: "key-test",
  clientId: "api-key:key-test",
  scopes: [],
  extra: {
    authKind: "api_key",
    teamId: "team-1",
    account: null,
  },
};

function createHandler() {
  return createMcpHandler(() => buildMcpServer(), {
    legacy: "stateless",
  });
}

function transportFor(handler: McpHttpHandler, authInfo = apiKeyAuth) {
  return new StreamableHTTPClientTransport(endpoint, {
    fetch: (input, init) =>
      handler.fetch(new Request(input as any, init), { authInfo }),
  });
}

const closeables: Array<{ close(): Promise<void> }> = [];

afterEach(async () => {
  await Promise.allSettled(closeables.splice(0).map((item) => item.close()));
});

describe("FrontLit MCP server", () => {
  it("serves the complete deterministic tool catalog on 2026-07-28", async () => {
    const handler = createHandler();
    const client = new Client(
      { name: "frontlit-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    closeables.push(client, handler);

    await client.connect(transportFor(handler));
    expect(client.getProtocolEra()).toBe("modern");

    const result = await client.listTools();
    const policyNames = Object.keys(listMcpToolPolicies()).sort();
    expect(result.tools).toHaveLength(141);
    expect(result.tools.map((tool) => tool.name).sort()).toEqual(policyNames);
    expect(new Set(result.tools.map((tool) => tool.name)).size).toBe(141);
    expect(result.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "list_articles",
        "create_article",
        "list_documentation_pages",
        "create_documentation_section",
        "list_documentation_improvements",
        "get_documentation_improvement",
        "review_documentation_improvement",
        "create_documentation_improvement_draft",
        "list_product_updates",
        "publish_product_update",
        "get_inbox_ai_settings",
        "update_inbox_ai_settings",
        "list_cookie_consents",
      ]),
    );
    expect(result.tools.map((tool) => tool.name)).not.toEqual(
      expect.arrayContaining([
        "list_blog_posts",
        "list_docs",
        "list_changelog_entries",
      ]),
    );
    for (const removed of [
      "connect_github_product_updates",
      "get_github_product_updates_integration",
      "disconnect_github_product_updates",
      "import_github_releases",
    ]) {
      expect(result.tools.map((tool) => tool.name)).not.toContain(removed);
    }
    const settingsTool = result.tools.find(
      (tool) => tool.name === "update_team_settings",
    );
    expect(Object.keys(settingsTool?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["codeSnippets", "cookieConsent"]),
    );
    const properties = (settingsTool?.inputSchema.properties ?? {}) as Record<
      string,
      any
    >;
    expect(Object.keys(properties)).not.toContain("codeInjectionHead");
    expect(properties.codeSnippets).toMatchObject({ type: "array", maxItems: 30 });
    expect(properties.codeSnippets.items.required).toEqual(
      expect.arrayContaining(["name", "code", "location", "category"]),
    );
    expect(properties.codeSnippets.items.required).not.toContain("id");
    const cookieConsentInput = (
      settingsTool?.inputSchema.properties as Record<string, any> | undefined
    )?.cookieConsent;
    expect(Object.keys(cookieConsentInput?.properties ?? {})).toContain("localized");
    const consentLog = result.tools.find(
      (tool) => tool.name === "list_cookie_consents",
    );
    expect(Object.keys(consentLog?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["consentId", "page", "itemsPerPage"]),
    );
    expect(consentLog?.annotations).toMatchObject({ readOnlyHint: true });
    expect(result.ttlMs).toBe(300_000);
    expect(result.cacheScope).toBe("private");
    for (const tool of result.tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema).toMatchObject({ type: "object" });
      expect(tool.outputSchema).toBeTruthy();
      expect(tool.annotations).toBeTruthy();
    }

    const refreshed = await client.listTools(undefined, {
      cacheMode: "refresh",
    });
    expect(refreshed.tools.map((tool) => tool.name)).toEqual(
      result.tools.map((tool) => tool.name),
    );
  });

  it("rejects modern envelope/header mismatches", async () => {
    const handler = createHandler();
    const client = new Client(
      { name: "frontlit-header-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    closeables.push(client, handler);
    let tamperHeaders = false;
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => {
        const request = new Request(input as any, init);
        if (!tamperHeaders) {
          return handler.fetch(request, { authInfo: apiKeyAuth });
        }
        const headers = new Headers(request.headers);
        headers.set("Mcp-Method", "tools/call");
        return handler.fetch(new Request(request, { headers }), {
          authInfo: apiKeyAuth,
        });
      },
    });

    await client.connect(transport);
    tamperHeaders = true;
    await expect(
      client.listTools(undefined, { cacheMode: "refresh" }),
    ).rejects.toThrow();
  });

  it("enforces OAuth scopes and account-only policy while preserving fixed-team keys", () => {
    const apiKeyContext = {
      mcpReq: {},
      http: { authInfo: apiKeyAuth },
    } as unknown as ServerContext;
    expect(authorizeMcpTool("send_broadcast", apiKeyContext)).toBeNull();
    // An API key lists its own team, but can't create one.
    expect(authorizeMcpTool("list_teams", apiKeyContext)).toBeNull();
    expect(authorizeMcpTool("create_team", apiKeyContext)).toMatchObject({
      isError: true,
    });

    const oauthContext = {
      mcpReq: {},
      http: {
        authInfo: {
          token: "oauth-token",
          clientId: "client-1",
          scopes: [MCP_SCOPES.pagesRead],
          extra: {
            authKind: "oauth",
            teamId: "team-1",
            account: { id: "account-1" },
            isOwner: true,
          },
        },
      },
    } as unknown as ServerContext;

    expect(authorizeMcpTool("list_pages", oauthContext)).toBeNull();
    const articleContext = {
      ...oauthContext,
      http: {
        authInfo: {
          ...oauthContext.http!.authInfo!,
          scopes: [MCP_SCOPES.articlesRead],
        },
      },
    } as unknown as ServerContext;
    expect(authorizeMcpTool("list_articles", articleContext)).toBeNull();
    expect(authorizeMcpTool("list_documentation_pages", articleContext)).toMatchObject({
      isError: true,
    });
    const ownerTeamContext = {
      ...oauthContext,
      http: {
        authInfo: {
          ...oauthContext.http!.authInfo!,
          scopes: [MCP_SCOPES.teamsWrite],
        },
      },
    } as unknown as ServerContext;
    expect(isAccountOnlyMcpTool("delete_team")).toBe(false);
    expect(authorizeMcpTool("delete_team", ownerTeamContext)).toBeNull();
    const restricted = {
      mcpReq: {},
      http: {
        authInfo: {
          token: "oauth-token",
          clientId: "client-1",
          scopes: [MCP_SCOPES.pagesWrite],
          extra: {
            authKind: "oauth",
            teamId: "team-1",
            account: { id: "account-1" },
            isOwner: false,
            permissions: ["pages:read"],
          },
        },
      },
    } as unknown as ServerContext;
    expect(authorizeMcpTool("create_page", restricted as any)).toMatchObject({
      isError: true,
      content: [
        expect.objectContaining({
          text: expect.stringContaining("pages:write"),
        }),
      ],
    });
    expect(authorizeMcpTool("send_broadcast", oauthContext)).toMatchObject({
      isError: true,
      content: [
        expect.objectContaining({
          text: expect.stringContaining(MCP_SCOPES.broadcastsSend),
        }),
      ],
    });
    expect(() => authorizeMcpTool("unregistered_tool", oauthContext)).toThrow(
      "has no authorization policy",
    );
  });

  it("normalizes nested Date values consistently in text and structured output", () => {
    const createdAt = new Date("2026-08-10T00:00:00.000Z");
    const result = jsonResult({
      item: { createdAt },
      history: [{ updatedAt: createdAt }],
    });

    expect(result.structuredContent).toEqual({
      item: { createdAt: createdAt.toISOString() },
      history: [{ updatedAt: createdAt.toISOString() }],
    });
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  });
});
