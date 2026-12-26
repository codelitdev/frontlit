import path from "node:path";
import { fileURLToPath } from "node:url";

const monorepoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  outputFileTracingRoot: monorepoRoot,
  transpilePackages: [
    "@codelitdev/design-system",
    "@frontlit/api-contract",
    "@frontlit/media-uploader",
    "@frontlit/page-builder",
    "@frontlit/text-editor",
    "@sendlit/email-blocks",
    "@sendlit/email-editor",
  ],
  // These packages do not declare `sideEffects: false`, so without this any
  // import from them ships the whole email editor. Experimental in Next.
  experimental: {
    optimizePackageImports: ["@sendlit/email-blocks", "@sendlit/email-editor"],
  },
  // The admin app has no next/image, so it needs no optimizer endpoint. The
  // Dockerfile relies on this to leave out sharp.
  images: { unoptimized: true },
  // Per the Next.js PWA guide: the service worker must never be served
  // from a cache, so agents get updates to it on their next visit.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/pages",
        destination: "/website/pages",
        permanent: true,
      },
      {
        source: "/settings/branding",
        destination: "/website/branding",
        permanent: true,
      },
      {
        source: "/settings/domain",
        destination: "/website/domain",
        permanent: true,
      },
      {
        source: "/settings/code-injection",
        destination: "/website/code-injection",
        permanent: true,
      },
      {
        source: "/settings/chatbot",
        destination: "/website/chatbot",
        permanent: true,
      },
      // Help desk settings became the Email channel.
      {
        source: "/website",
        has: [{ type: "query", key: "tab", value: "help-desk" }],
        destination: "/settings/channels",
        permanent: true,
      },
      {
        source: "/website/help-desk",
        destination: "/settings/channels",
        permanent: true,
      },
      {
        source: "/settings/help-desk",
        destination: "/settings/channels",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
