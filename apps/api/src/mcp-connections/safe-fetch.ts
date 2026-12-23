import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable, Transform } from "node:stream";
import { isPublicRoutableHost } from "@better-auth/core/utils/host";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const NO_BODY_STATUSES = new Set([204, 205, 304]);

/** An address we don't connect to. The message can be shown to the team. */
export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedAddressError";
  }
}

export function mcpConnectionsEnabled(env = process.env): boolean {
  return env.MCP_CONNECTIONS_ENABLED !== "false";
}

/** Internal hosts that whoever runs this server lets teams connect to. */
function isAllowedPrivateHost(hostname: string): boolean {
  return (process.env.MCP_ALLOWED_PRIVATE_HOSTS ?? "")
    .split(",")
    .some((host) => host.trim().toLowerCase() === hostname);
}

const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, "").toLowerCase();

/** Checks what can be checked without connecting. */
export function assertAllowedUrl(url: URL): void {
  if (url.username || url.password)
    throw new BlockedAddressError("The address can't contain a username or password.");
  if (isAllowedPrivateHost(bareHost(url))) {
    if (url.protocol === "https:" || url.protocol === "http:") return;
  }
  if (url.protocol !== "https:")
    throw new BlockedAddressError("The address must start with https://.");
}

/** The address to connect to, after checking every one the name has. */
async function resolveAllowed(url: URL) {
  assertAllowedUrl(url);
  const host = bareHost(url);
  const addresses = await lookup(host, { all: true, verbatim: true });
  if (!addresses.length) throw new Error(`No address for ${host}`);
  if (
    !isAllowedPrivateHost(host) &&
    !addresses.every(({ address }) => isPublicRoutableHost(address))
  )
    throw new BlockedAddressError("This address isn't reachable from the internet.");
  return addresses[0];
}

function toHeaders(raw: NodeJS.Dict<string | string[]>) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw))
    for (const item of [value ?? []].flat()) headers.append(name, item);
  return headers;
}

async function send(url: URL, request: Request, body: Buffer, signal: AbortSignal) {
  const address = await resolveAllowed(url);
  const secure = url.protocol === "https:";
  return new Promise<Response>((resolve, reject) => {
    const outgoing = (secure ? httpsRequest : httpRequest)(
      url,
      {
        agent: false,
        method: request.method,
        headers: {
          ...Object.fromEntries(request.headers),
          host: url.host,
          "accept-encoding": "identity",
          ...(body.length ? { "content-length": String(body.length) } : {}),
        },
        signal,
        ...(secure && !isIP(bareHost(url)) ? { servername: url.hostname } : {}),
        // Connects to the address that was checked, whatever DNS says next.
        lookup: (_host, options, callback) => {
          if (options.all) callback(null, [address]);
          else callback(null, address.address, address.family);
        },
      },
      (incoming) => {
        const status = incoming.statusCode ?? 500;
        let size = 0;
        const capped = new Transform({
          transform(chunk, _encoding, done) {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              done(new Error("The response is too large"));
              outgoing.destroy();
            } else done(null, chunk);
          },
        });
        incoming.on("error", (error) => capped.destroy(error));
        const empty = request.method === "HEAD" || NO_BODY_STATUSES.has(status);
        if (empty) incoming.resume();
        else incoming.pipe(capped);
        resolve(
          new Response(empty ? null : (Readable.toWeb(capped) as ReadableStream), {
            status,
            statusText: incoming.statusMessage,
            headers: toHeaders(incoming.headers),
          }),
        );
      },
    );
    outgoing.once("error", reject);
    outgoing.end(body);
  });
}

/**
 * The only way FrontLit contacts an address a customer gave us
 * (docs/mcp-connections.md §10). It reaches public addresses only, over
 * HTTPS, and never follows a redirect to another site.
 */
export async function safeFetch(
  input: string | URL,
  init?: RequestInit,
): Promise<Response> {
  if (!mcpConnectionsEnabled())
    throw new BlockedAddressError("MCP connections are turned off on this server.");
  let url = new URL(input);
  assertAllowedUrl(url);
  const request = new Request(url.href, init);
  const body = Buffer.from(await request.arrayBuffer());
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]);
  for (let redirects = 0; ; redirects++) {
    const response = await send(url, request, body, signal);
    const location = response.headers.get("location");
    if (
      !location ||
      response.status < 300 ||
      response.status > 399 ||
      request.method !== "GET" ||
      init?.redirect === "manual"
    )
      return response;
    const next = new URL(location, url);
    await response.body?.cancel();
    if (next.origin !== url.origin || redirects >= MAX_REDIRECTS)
      throw new BlockedAddressError("The server redirects to another address.");
    url = next;
  }
}
