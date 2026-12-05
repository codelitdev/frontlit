/**
 * Hosts whose images the public sites may optimize. Read at runtime, so one
 * published image serves any media CDN (a self-hosted MediaLit included):
 * set `IMAGE_REMOTE_HOSTS` (comma-separated hostnames) on the container.
 *
 * The list decides which `<img>` get an optimizer URL (lib/images.ts) and
 * which sources `/_next/image` accepts (proxy.ts), so the optimizer is not
 * an open proxy. next.config.mjs lets the optimizer itself accept any https
 * host, because its own allowlist is fixed at build time.
 */
const DEFAULT_HOSTS = ["cdn.medialit.cloud", "images.unsplash.com"];

export const imageRemoteHosts = (process.env.IMAGE_REMOTE_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);

if (imageRemoteHosts.length === 0) imageRemoteHosts.push(...DEFAULT_HOSTS);

/** Whether `src` is an https URL on an allowed image host. */
export function isOptimizableImage(src) {
  try {
    const { protocol, hostname } = new URL(src);
    return protocol === "https:" && imageRemoteHosts.includes(hostname);
  } catch {
    return false;
  }
}
