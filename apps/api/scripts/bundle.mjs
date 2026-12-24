// Bundles the API into self-contained files in dist/, so it runs without
// node_modules. The entry paths are used by the Docker image, Compose and the
// deployment jobs; keep them stable.
import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(appDir, "dist");
const require = createRequire(import.meta.url);

await rm(dist, { recursive: true, force: true });

await build({
  absWorkingDir: appDir,
  entryPoints: [
    "src/index.ts",
    "src/db/migrate.ts",
    "src/documentation/deletion-ledger-cli.ts",
  ],
  outbase: "src",
  outdir: dist,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  // Names and line breaks stay, so stack traces are still readable.
  minifySyntax: true,
  minifyWhitespace: true,
  lineLimit: 200,
  // A CommonJS bundle has no import.meta; @discordjs/ws reads it on load. Being
  // first in the file, this also keeps esbuild from making every dependency
  // strict-mode code: each keeps its own "use strict", or none.
  banner: {
    js: 'const importMetaUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  define: { "import.meta.url": "importMetaUrl" },
  // Optional native bindings of `pg` and `ws`, which are not installed.
  external: ["pg-native", "bufferutil", "utf-8-validate"],
  logLevel: "info",
  plugins: [
    {
      // swagger-ui-express serves the directory this module returns. Point it
      // at the copied assets below; bundled as is, it would return dist/ and
      // serve the API's own code.
      name: "swagger-ui-assets",
      setup({ onLoad }) {
        onLoad({ filter: /swagger-ui-dist[\\/]absolute-path\.js$/ }, () => ({
          contents:
            'module.exports = () => require("node:path").join(__dirname, "swagger-ui");',
        }));
      },
    },
  ],
});

// The files the API reference page at /docs loads.
const swaggerUi = path.dirname(
  createRequire(require.resolve("swagger-ui-express")).resolve(
    "swagger-ui-dist/absolute-path.js",
  ),
);
await mkdir(path.join(dist, "swagger-ui"));
for (const file of [
  "favicon-16x16.png",
  "favicon-32x32.png",
  "oauth2-redirect.html",
  "oauth2-redirect.js",
  "swagger-ui-bundle.js",
  "swagger-ui-standalone-preset.js",
  "swagger-ui.css",
]) {
  await cp(path.join(swaggerUi, file), path.join(dist, "swagger-ui", file));
}
