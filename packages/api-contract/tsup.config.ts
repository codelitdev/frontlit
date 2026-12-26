import { defineConfig, Options } from "tsup";

export default defineConfig((options: Options) => ({
  treeshake: true,
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: !process.env.SKIP_TYPES,
  minify: false,
  clean: true,
  ...options,
}));
