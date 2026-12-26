import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({
  db: await makeTestDb(),
  sqlTransactionsEnabled: false,
}));
const mail = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("../utils/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/mail")>()),
  sendMail: mail.sendMail,
}));

import { db as testDb } from "../db/client";
import { jwks } from "../db/schema";
import { auth, authBaseUrl, authIssuer, mcpResourceUrl } from "./better-auth";
import { resolveAuth } from "./resolve-auth";

const db = testDb as unknown as TestDb;
const redirectUri = "http://127.0.0.1:43110/callback";
let cookie = "";

function call(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return auth.handler(
    new Request(`${authIssuer}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin: authBaseUrl,
        ...(cookie ? { cookie } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body:
        body instanceof URLSearchParams
          ? body.toString()
          : body
            ? JSON.stringify(body)
            : undefined,
    }),
  );
}

/** Where a JSON or a 302 answer sends the browser. */
async function redirectOf(response: Response) {
  const url =
    response.headers.get("location") ??
    ((await response.json()) as { url: string }).url;
  return new URL(url, authBaseUrl);
}

/** The claims of an EdDSA token, once a key published at /jwks verifies it. */
async function verifiedClaims(token: string) {
  const response = await call("/jwks");
  const { keys } = (await response.json()) as {
    keys: ({ kid: string } & Record<string, unknown>)[];
  };
  const [header, payload, signature] = token.split(".");
  const decode = (part: string) =>
    JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>;
  const key = keys.find(({ kid }) => kid === decode(header).kid);
  const valid = verify(
    null,
    Buffer.from(`${header}.${payload}`),
    createPublicKey({ key: key!, format: "jwk" }),
    Buffer.from(signature, "base64url"),
  );
  expect(valid).toBe(true);
  return decode(payload);
}

// The tests run in order: the first needs a database without a signing key.
describe("session checks without a signed JWT", () => {
  beforeAll(async () => {
    const email = "owner@example.com";
    await call("/email-otp/send-verification-otp", { email, type: "sign-in" });
    const otp = /: (\d{6})$/.exec(mail.sendMail.mock.calls[0][0].text)![1];
    const signedIn = await call("/sign-in/email-otp", { email, otp });
    expect(signedIn.status).toBe(200);
    cookie = signedIn.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("returns the session without the header or a signing key", async () => {
    const response = await call("/get-session");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { email: "owner@example.com" },
    });
    expect(response.headers.get("set-auth-jwt")).toBeNull();
    expect(response.headers.get("access-control-expose-headers")).toBeNull();
    await expect(resolveAuth({ headers: { cookie } })).resolves.toMatchObject({
      status: "authenticated",
      kind: "session",
    });
    expect(await db.select().from(jwks)).toHaveLength(0);
  });

  it("still issues an MCP access token that the key set verifies", async () => {
    const registered = await call("/oauth2/register", {
      client_name: "Test client",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      application_type: "native",
      grant_types: ["authorization_code"],
      response_types: ["code"],
      scope: "teams:read",
    });
    const client = (await registered.json()) as { client_id: string };
    expect(client.client_id, JSON.stringify(client)).toBeTruthy();

    const verifier = randomBytes(32).toString("base64url");
    const authorize = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: redirectUri,
      scope: "teams:read",
      state: "test-state",
      resource: mcpResourceUrl,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    const consentPage = await redirectOf(await call(`/oauth2/authorize?${authorize}`));
    expect(consentPage.pathname).toBe("/oauth/consent");
    const callback = await redirectOf(
      await call("/oauth2/consent", {
        accept: true,
        oauth_query: consentPage.search.slice(1),
      }),
    );
    const issued = await call(
      "/oauth2/token",
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code: callback.searchParams.get("code")!,
        code_verifier: verifier,
        resource: mcpResourceUrl,
      }),
      { "content-type": "application/x-www-form-urlencoded" },
    );
    const token = (await issued.json()) as { access_token: string };
    expect(issued.status, JSON.stringify(token)).toBe(200);

    expect(await verifiedClaims(token.access_token)).toMatchObject({ iss: authIssuer });
    // The bearer check downloads the key set from this same server.
    vi.stubGlobal("fetch", (...args: ConstructorParameters<typeof Request>) =>
      auth.handler(new Request(...args)),
    );
    await expect(
      resolveAuth({ authorization: `Bearer ${token.access_token}` }, undefined, {
        expectedAudience: mcpResourceUrl,
      }),
    ).resolves.toMatchObject({ status: "authenticated", kind: "oauth" });
  });

  it("still signs a session token on request at /token", async () => {
    const response = await call("/token");
    expect(response.status).toBe(200);
    const { token } = (await response.json()) as { token: string };
    expect(await verifiedClaims(token)).toMatchObject({ email: "owner@example.com" });
  });
});
