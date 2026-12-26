import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    setupFiles: ["src/test/setup.ts"],
    // Each file boots its own in-memory PGlite instance (see src/test/db.ts);
    // WASM postgres startup is the dominant cost, so keep files parallel but
    // tests within a file sequential (they share that instance).
    fileParallelism: true,
    // Each worker holds the app and a WASM Postgres. One per core ran a 16 GB
    // machine out of memory; `--maxWorkers` still overrides this. A CI runner
    // has nothing else to do, so it doesn't keep a core free.
    maxWorkers: Math.min(
      4,
      Math.max(1, availableParallelism() - (process.env.CI ? 0 : 1)),
    ),
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
