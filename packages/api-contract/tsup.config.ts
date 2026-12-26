import { defineConfig, Options } from "tsup";

export default defineConfig((options: Options) => ({
  treeshake: true,
  entry: ["src/index.ts", "src/locales.ts", "src/content-paths.ts"],
  format: ["esm"],
  dts: true,
  minify: false,
  clean: true,
  ...options,
}));
