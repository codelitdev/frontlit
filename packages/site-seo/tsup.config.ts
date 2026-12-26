import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  dts: !process.env.SKIP_TYPES,
  sourcemap: true,
  clean: true,
  treeshake: true,
});
