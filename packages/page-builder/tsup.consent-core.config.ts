import { defineConfig } from "tsup";

// The React-free `./consent/core` entry as one self-contained file, so a
// server (the API image) can ship it alone, like `./schema`. Hosts use it to
// compute the categories in use and to read the consent cookie.
export default defineConfig({
  entry: { "consent/core": "src/consent/core/index.ts" },
  outDir: "dist",
  format: ["esm"],
  dts: !process.env.SKIP_TYPES,
  sourcemap: true,
  clean: false,
  splitting: false,
});
