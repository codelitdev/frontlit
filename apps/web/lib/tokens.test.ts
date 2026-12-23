import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isStaleTeamSelectionError,
  needsTeamSelection,
  resolveCurrentTeamId,
} from "./tokens";

describe("needsTeamSelection", () => {
  it("is true for explicit missing-team selection errors", () => {
    expect(needsTeamSelection(409, "no_team")).toBe(true);
    expect(needsTeamSelection(409, "team_required")).toBe(true);
  });

  it("does not reinterpret unrelated 409 conflicts as team selection", () => {
    expect(
      needsTeamSelection(
        409,
        "Configure the email delivery connection in Settings first",
      ),
    ).toBe(false);
    expect(needsTeamSelection(409, "duplicate_slug")).toBe(false);
    expect(needsTeamSelection(409)).toBe(false);
  });

  it("is true for a 400 invalid_team_id", () => {
    expect(needsTeamSelection(400, "invalid_team_id")).toBe(true);
  });

  it("is true for a 403 not_a_team_member", () => {
    expect(needsTeamSelection(403, "not_a_team_member")).toBe(true);
  });

  it("is false for unrelated errors", () => {
    expect(needsTeamSelection(404, "not_found")).toBe(false);
    expect(needsTeamSelection(400, "validation_error")).toBe(false);
  });
});

describe("isStaleTeamSelectionError", () => {
  it("flags invalid_team_id and not_a_team_member as stale", () => {
    expect(isStaleTeamSelectionError("invalid_team_id")).toBe(true);
    expect(isStaleTeamSelectionError("not_a_team_member")).toBe(true);
  });

  it("does not flag a plain missing-selection case", () => {
    expect(isStaleTeamSelectionError(undefined)).toBe(false);
  });
});

describe("resolveCurrentTeamId", () => {
  it("returns the sole team when there is exactly one", () => {
    expect(resolveCurrentTeamId([{ teamId: "team_a" }])).toBe("team_a");
  });

  it("returns null when there are several teams and no cookie", async () => {
    vi.resetModules();
    const { resolveCurrentTeamId } = await import("./tokens");
    expect(
      resolveCurrentTeamId([{ teamId: "team_a" }, { teamId: "team_b" }]),
    ).toBeNull();
  });

  it("returns null when the account has no teams", () => {
    expect(resolveCurrentTeamId([])).toBeNull();
  });
});

describe("a tab's team", () => {
  const teams = [{ teamId: "team_a" }, { teamId: "team_b" }];
  const events = new EventTarget();
  const page = Object.assign(events, { cookie: "", visibilityState: "visible" });

  /** Loads the page afresh, as a new tab would. */
  async function openTab(cookie: string) {
    vi.resetModules();
    page.cookie = cookie;
    vi.stubGlobal("document", page);
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), { location: { protocol: "https:" } }),
    );
    return import("./tokens");
  }
  afterEach(() => vi.unstubAllGlobals());

  it("stays the same when another tab switches", async () => {
    const tab = await openTab("frontlit_team_id=team_a");
    expect(tab.teamHeaders()).toEqual({});
    expect(tab.resolveCurrentTeamId(teams)).toBe("team_a");
    page.cookie = "frontlit_team_id=team_b";
    expect(tab.resolveCurrentTeamId(teams)).toBe("team_a");
    expect(tab.teamHeaders()).toEqual({ "x-frontlit-team-id": "team_a" });
  });

  it("falls back to the selected team when the tab's team is gone", async () => {
    const tab = await openTab("frontlit_team_id=team_a");
    tab.resolveCurrentTeamId(teams);
    page.cookie = "frontlit_team_id=team_b";
    expect(tab.resolveCurrentTeamId([{ teamId: "team_b" }])).toBe("team_b");
  });

  it("becomes the selected team when someone returns to the tab", async () => {
    const tab = await openTab("frontlit_team_id=team_a");
    tab.resolveCurrentTeamId(teams);
    const stop = tab.keepTeamCookieInStep();
    page.cookie = "frontlit_team_id=team_b";
    page.dispatchEvent(new Event("visibilitychange"));
    expect(page.cookie).toContain("frontlit_team_id=team_a;");
    stop();
  });
});
