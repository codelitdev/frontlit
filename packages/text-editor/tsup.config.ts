import { defineConfig } from "tsup";
import pkg from "./package.json" with { type: "json" };

const externalDeps = [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.peerDependencies ?? {}),
];

export default defineConfig({
  entry: {
    index: "src/index.ts",
    docs: "src/docs.ts",
    headings: "src/docs/headings.ts",
    blocks: "src/core/index.ts",
    profiles: "src/profiles.ts",
  },
  format: ["esm"],
  dts: !process.env.SKIP_TYPES,
  sourcemap: true,
  // The build script empties dist/ first. Cleaning here would delete what the
  // other bundles write at the same time.
  clean: false,
  // Independent entries keep the server profile out of client-marked chunks.
  splitting: false,
  treeshake: true,
  external: externalDeps,
  injectStyle: false,
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
});
