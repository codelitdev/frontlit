import { createHmac, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { contract } from "@frontlit/api-contract";
import { eq } from "drizzle-orm";
import express, { type Router } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { accounts, authSession, authUser } from "../db/schema";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({
  db: await makeTestDb(),
  sqlTransactionsEnabled: false,
}));

// Sessions, API keys, signed OAuth tokens, team resolution and operation
// policy are all real here; only the database is swapped.
describe("documentation router with real middleware", () => {
  const guarded = [
    "/content/documentation/sections",
    "/content/documentation/github",
    "/content/documentation",
    "/content/articles",
    "/content/product-updates",
  ];
  const servers: Server[] = [];
  let origin: string;
  let headers: Record<
    | "session"
    | "foreignSession"
    | "mismatchedKey"
    | "supportKey"
    | "oauth"
    | "wrongAudience",
    Record<string, string>
  >;

  async function listen(app: express.Express) {
    const server = app.listen(0, "127.0.0.1");
    servers.push(server);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  beforeAll(async () => {
    const root = express();
    origin = await listen(root);
    // Read when the auth modules load, so set before importing the app.
    vi.stubEnv("API_PUBLIC_URL", origin);
    const db = (await import("../db/client.js")).db as unknown as TestDb;
    const { auth } = await import("../auth/better-auth.js");
    const { createApiKey } = await import("../apikey/queries.js");
    root.use((await import("../app.js")).createApp());

    async function signedInOwner() {
      const { team, account } = await seedTeam(db);
      const userId = randomUUID();
      const token = randomUUID();
      const now = new Date();
      await db.insert(authUser).values({
        id: userId,
        email: account.email,
        name: "Owner",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      await db
        .update(accounts)
        .set({ authUserId: userId })
        .where(eq(accounts.id, account.id));
      await db.insert(authSession).values({
        id: randomUUID(),
        token,
        userId,
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        createdAt: now,
        updatedAt: now,
      });
      const signature = createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
        .update(token)
        .digest("base64");
      const cookie = `frontlit.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
      return { team, userId, cookie };
    }
    const owner = await signedInOwner();
    const stranger = await signedInOwner();
    const bearer = async (audience: string) => {
      const now = Math.floor(Date.now() / 1000);
      const { token } = await auth.api.signJWT({
        body: {
          payload: {
            sub: owner.userId,
            client_id: "test-client",
            scope: "documentation:read",
            iss: `${origin}/api/auth`,
            aud: audience,
            iat: now,
            exp: now + 600,
          },
        },
      });
      return `Bearer ${token}`;
    };
    const team = { "x-frontlit-team-id": owner.team.teamId };
    headers = {
      session: { ...team, cookie: owner.cookie },
      foreignSession: { ...team, cookie: stranger.cookie },
      mismatchedKey: {
        ...team,
        "x-frontlit-apikey": (await createApiKey(stranger.team.id)).secret,
      },
      supportKey: {
        "x-frontlit-apikey": (
          await createApiKey(owner.team.id, "Support", undefined, "support:sessions")
        ).secret,
      },
      oauth: { ...team, authorization: await bearer(origin) },
      wrongAudience: { ...team, authorization: await bearer(`${origin}/mcp`) },
    };
  });

  afterAll(async () => {
    for (const server of servers)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    vi.unstubAllEnvs();
  });

  it.each(guarded)("guards %s", async (path) => {
    const outcome = async (credentials?: Record<string, string>) => {
      const response = await fetch(origin + path, { headers: credentials });
      const body = (await response.json()) as { error?: string };
      return [response.status, body.error];
    };
    expect(await outcome()).toEqual([401, "unauthorized"]);
    expect(await outcome(headers.wrongAudience)).toEqual([401, "invalid_token"]);
    expect(await outcome(headers.foreignSession)).toEqual([403, "not_a_team_member"]);
    expect(await outcome(headers.mismatchedKey)).toEqual([403, "team_mismatch"]);
    expect(await outcome(headers.supportKey)).toEqual([403, "insufficient_scope"]);
    expect(await outcome(headers.session)).toEqual([200, undefined]);
  });

  it.each(guarded.slice(0, 3))("keeps %s private and unindexed", async (path) => {
    for (const credentials of [headers.session, headers.oauth]) {
      const response = await fetch(origin + path, { headers: credentials });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
    }
  });

  it("refuses every operation of a child mounted without the parent", async () => {
    const children: Array<[Router, Record<string, any>, string]> = [
      [
        (await import("./routes.js")).default as unknown as Router,
        contract.content.documentationSections,
        guarded[0],
      ],
      [
        (await import("./github/routes.js")).default as unknown as Router,
        contract.content.documentationGithub,
        guarded[1],
      ],
      [
        (await import("../documents/docs-routes.js")).default as unknown as Router,
        contract.content.documentation,
        guarded[2],
      ],
    ];
    for (const [router, routes, path] of children) {
      const app = express();
      app.use(express.json());
      app.use(router);
      const alone = await listen(app);
      const response = await fetch(alone + path, { headers: headers.session });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: "not_a_team_member" });

      for (const route of Object.values(routes)) {
        const { status } = await fetch(
          alone + route.path.replace(/:\w+/g, () => randomUUID()),
          {
            method: route.method,
            headers: { ...headers.session, "content-type": "application/json" },
            body: route.method === "GET" ? undefined : "{}",
          },
        );
        // 400: the request was malformed, which is checked before the operation.
        expect([400, 403], `${route.method} ${route.path}`).toContain(status);
      }
    }
  });
});
