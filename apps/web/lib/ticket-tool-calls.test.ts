import { describe, expect, it } from "vitest";
import { placeToolCalls } from "./ticket-tool-calls";

const at = (second: number) => ({
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString(),
});

describe("placeToolCalls", () => {
  it("shows a lookup between the question and the reply that used it", () => {
    const first = at(5);
    const second = at(25);
    expect(placeToolCalls([at(0), at(10), at(20), at(30)], [first, second])).toEqual([
      [],
      [first],
      [],
      [second],
      [],
    ]);
  });

  it("shows a lookup that waits for a teammate after the handover message", () => {
    const waiting = at(11);
    expect(placeToolCalls([at(0), at(10)], [waiting])).toEqual([[], [], [waiting]]);
  });
});
