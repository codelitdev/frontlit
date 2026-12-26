import { expect, it, vi } from "vitest";

const compile = vi.hoisted(() => vi.fn());

vi.mock("../db/client", () => ({ db: {}, pool: {} }));
vi.mock("@modelcontextprotocol/server", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("@modelcontextprotocol/server")>();
  compile.mockImplementation(sdk.fromJsonSchema);
  return { ...sdk, fromJsonSchema: compile };
});

import { listMcpToolPolicies } from "./policy";
import { buildMcpServer } from "./server";

// index.ts builds one server before it listens and relies on this.
it("compiles every tool schema in the first build and none in the next", () => {
  buildMcpServer();
  // One input and one output schema per tool.
  expect(compile).toHaveBeenCalledTimes(Object.keys(listMcpToolPolicies()).length * 2);

  compile.mockClear();
  buildMcpServer();
  expect(compile).not.toHaveBeenCalled();
});
