import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    globalSetup: ["src/test/global-setup.ts"],
    setupFiles: ["src/test/setup.ts"],
    // Each file boots its own in-memory PGlite instance from the snapshot
    // global-setup.ts migrates (see src/test/db.ts); keep files parallel but
    // tests within a file sequential (they share that instance).
    fileParallelism: true,
    // Vitest leaves one core free by default; a CI runner has nothing else to do.
    maxWorkers: process.env.CI ? "100%" : undefined,
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
