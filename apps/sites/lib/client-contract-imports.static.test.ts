import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const IMPORT =
  /^(?:import|export)\s+(?!type\b)(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']/gm;

function clientFiles() {
  return ["components", "lib", "app"]
    .flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" }).map(
        (file) => path.join(root, dir, file),
      ),
    )
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .filter((file) => /^["']use client["']/.test(readFileSync(file, "utf8")));
}

function resolveLocal(from: string, specifier: string) {
  if (!/^(@\/|\.)/.test(specifier)) return undefined;
  const base = specifier.startsWith("@/")
    ? path.join(root, specifier.slice(2))
    : path.resolve(path.dirname(from), specifier);
  return [`${base}.ts`, `${base}.tsx`].find(existsSync);
}

describe("client imports of @frontlit/api-contract", () => {
  it("never load the package root, which ships Zod and every API schema", () => {
    const seen = new Set(clientFiles());
    const offenders: string[] = [];
    // A Set iterates over entries added during the loop, so this also follows
    // the plain modules that client files import.
    for (const file of seen) {
      for (const [, specifier] of readFileSync(file, "utf8").matchAll(IMPORT)) {
        if (specifier === "@frontlit/api-contract") {
          offenders.push(path.relative(root, file));
        }
        const local = resolveLocal(file, specifier);
        if (local) seen.add(local);
      }
    }

    expect(seen).toContain(path.join(root, "lib/consent-locale.ts"));
    expect(offenders).toEqual([]);
  });
});
