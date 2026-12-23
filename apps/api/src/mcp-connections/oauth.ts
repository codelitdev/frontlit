import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  OAuthError,
  OAuthErrorCode,
  auth,
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  selectResourceURL,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { isPublicRoutableHost } from "@better-auth/core/utils/host";
import { authBaseUrl, webClientUrl } from "../auth/better-auth";
import { decryptSecret, encryptSecret } from "../utils/crypto";
import { safeFetch } from "./safe-fetch";

const SIGN_IN_TTL_MS = 10 * 60 * 1000;

/** What `mcp_connections.encrypted_auth` holds. */
export type McpAuth = {
  /** With an API key. */
  header?: { name: string; value: string };
  /** The client a person created at the provider, if FrontLit couldn't. */
  ownClient?: { client_id: string; client_secret?: string };
  /** After signing in. */
  client?: StoredOAuthClientInformation;
  discovery?: OAuthDiscoveryState;
  tokens?: StoredOAuthTokens;
  /** A sign-in someone started. The rest stays in use until it's finished. */
  pending?: {
    state: string;
    expiresAt: number;
    accountId: string;
    codeVerifier: string;
    client: StoredOAuthClientInformation;
    discovery: OAuthDiscoveryState;
  };
};

export const readAuth = (encrypted: string | null): McpAuth =>
  encrypted ? JSON.parse(decryptSecret(encrypted)) : {};
export const writeAuth = (value: McpAuth) => encryptSecret(JSON.stringify(value));

/** The page in the dashboard that the provider returns to. */
export function mcpRedirectUrl() {
  return `${webClientUrl.replace(/\/$/, "")}/settings/integrations/mcp/callback`;
}

export const CLIENT_METADATA_PATH = "/mcp-connections/oauth/client.json";

/** FrontLit's own address as a client ID, for providers that support it. They
 * have to be able to read it, so a private install doesn't have one. */
function clientMetadataUrl(): string | undefined {
  const url = new URL(`${authBaseUrl.replace(/\/$/, "")}${CLIENT_METADATA_PATH}`);
  return url.protocol === "https:" && isPublicRoutableHost(url.hostname)
    ? url.toString()
    : undefined;
}

/** No `client_uri`: servers can require it to be on the API's own address, and
 * the dashboard is elsewhere. */
function clientMetadata(authMethod: string): OAuthClientMetadata {
  return {
    client_name: "FrontLit",
    redirect_uris: [mcpRedirectUrl()],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
  };
}

export function clientMetadataDocument() {
  return { client_id: clientMetadataUrl(), ...clientMetadata("none") };
}

/** How the server wants to be signed in to, from what it advertises. */
export async function discoverSignIn(serverUrl: string) {
  const response = await safeFetch(serverUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "FrontLit", version: "1.0.0" },
      },
    }),
  });
  await response.body?.cancel();
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response);
  const info = await discoverOAuthServerInfo(serverUrl, {
    resourceMetadataUrl,
    fetchFn: safeFetch,
  }).catch((error) => {
    if (response.ok) return null;
    throw error;
  });
  const metadata = info?.authorizationServerMetadata;
  const discovery: OAuthDiscoveryState | null =
    info && metadata
      ? { ...info, resourceMetadataUrl: resourceMetadataUrl?.toString() }
      : null;
  return {
    status: response.status,
    open: response.ok,
    discovery,
    scope,
    needsClient: Boolean(
      metadata &&
        !metadata.registration_endpoint &&
        !(metadata.client_id_metadata_document_supported && clientMetadataUrl()),
    ),
  };
}

/** Keeps the SDK's sign-in state in memory. The caller stores it. */
class SignIn implements OAuthClientProvider {
  readonly redirectUrl = mcpRedirectUrl();
  readonly clientMetadataUrl = clientMetadataUrl();
  tokensReceived?: StoredOAuthTokens;
  verifier = "";
  url?: URL;

  constructor(
    private readonly signInState: string,
    public discovery: OAuthDiscoveryState,
    public client?: StoredOAuthClientInformation,
  ) {}

  get clientMetadata() {
    const supported =
      this.discovery.authorizationServerMetadata?.token_endpoint_auth_methods_supported;
    const method =
      ["none", "client_secret_basic", "client_secret_post"].find((name) =>
        supported?.includes(name),
      ) ?? "none";
    return clientMetadata(method);
  }
  state = () => this.signInState;
  clientInformation = () => this.client;
  saveClientInformation(client: StoredOAuthClientInformation) {
    this.client = client;
  }
  tokens = () => undefined;
  saveTokens(tokens: StoredOAuthTokens) {
    this.tokensReceived = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.url = url;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier = () => this.verifier;
  discoveryState = () => this.discovery;
  saveDiscoveryState(discovery: OAuthDiscoveryState) {
    this.discovery = discovery;
  }
}

/** Starts a sign-in. Returns the page to open and what to remember of it. */
export async function startSignIn(input: {
  serverUrl: string;
  connectionId: string;
  accountId: string;
  ownClient?: McpAuth["ownClient"];
  discovery: OAuthDiscoveryState;
  scope?: string;
}) {
  // The provider sends it back, so it also says which connection this is.
  const state = `${input.connectionId}.${randomBytes(32).toString("base64url")}`;
  const provider = new SignIn(state, input.discovery, input.ownClient);
  await auth(provider, {
    serverUrl: input.serverUrl,
    scope: input.scope,
    fetchFn: safeFetch,
  });
  const pending: NonNullable<McpAuth["pending"]> = {
    state,
    expiresAt: Date.now() + SIGN_IN_TTL_MS,
    accountId: input.accountId,
    codeVerifier: provider.verifier,
    client: provider.client!,
    discovery: provider.discovery,
  };
  return { url: provider.url!.toString(), pending };
}

export const connectionIdOfState = (state: string) => state.split(".")[0];

/** Whether this is the sign-in that was started, by the same person. */
export function isPendingSignIn(
  pending: McpAuth["pending"],
  state: string,
  accountId: string,
): pending is NonNullable<McpAuth["pending"]> {
  if (!pending) return false;
  const expected = Buffer.from(pending.state);
  const given = Buffer.from(state);
  return (
    expected.length === given.length &&
    timingSafeEqual(expected, given) &&
    pending.accountId === accountId &&
    pending.expiresAt > Date.now()
  );
}

/** Turns the code the provider returned with into tokens. */
export async function completeSignIn(
  serverUrl: string,
  pending: NonNullable<McpAuth["pending"]>,
  code: string,
  iss?: string,
): Promise<Pick<McpAuth, "client" | "discovery" | "tokens">> {
  const provider = new SignIn(pending.state, pending.discovery, pending.client);
  provider.verifier = pending.codeVerifier;
  await auth(provider, {
    serverUrl,
    authorizationCode: code,
    iss,
    fetchFn: safeFetch,
  });
  return {
    client: provider.client,
    discovery: provider.discovery,
    tokens: provider.tokensReceived,
  };
}

/** The provider has withdrawn the access. Anything else may pass. */
const FINAL_REFRESH_ERRORS: string[] = [
  OAuthErrorCode.InvalidGrant,
  OAuthErrorCode.InvalidClient,
  OAuthErrorCode.UnauthorizedClient,
];

/** New tokens, or null when someone has to sign in again. The SDK's `auth`
 * would also ask for that when the provider is only down for a moment. */
export async function refreshTokens(
  serverUrl: string,
  { client, discovery, tokens }: McpAuth,
): Promise<StoredOAuthTokens | null> {
  if (!tokens?.refresh_token || !client || !discovery) return null;
  const provider = new SignIn("", discovery, client);
  try {
    const fresh = await refreshAuthorization(discovery.authorizationServerUrl, {
      metadata: discovery.authorizationServerMetadata,
      clientInformation: client,
      refreshToken: tokens.refresh_token,
      resource: await selectResourceURL(
        serverUrl,
        provider,
        discovery.resourceMetadata,
      ),
      fetchFn: safeFetch,
    });
    return { ...fresh, issuer: tokens.issuer };
  } catch (error) {
    if (error instanceof OAuthError && FINAL_REFRESH_ERRORS.includes(error.code))
      return null;
    throw error;
  }
}
