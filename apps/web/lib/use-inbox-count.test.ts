import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket, mount } from "@/test/hooks";
import { listChannels, listTickets } from "./api";
import { useInboxCount } from "./use-inbox-count";

const at = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("react", async (original) => ({
  ...(await original<object>()),
  ...(await import("@/test/hooks")),
}));
vi.mock("next/navigation", () => ({ usePathname: () => at.pathname }));
vi.mock("./public-config", () => ({ useApiPublicUrl: () => "http://localhost:4000" }));
vi.mock("./api", () => ({ listTickets: vi.fn(), listChannels: vi.fn() }));

const ticket = { status: "open", channel: "web", aiState: null, thread: null };

describe("the inbox count", () => {
  let page: EventTarget & { hidden: boolean };
  let waiting: number;
  let teamId: string;
  let tab: ReturnType<typeof mount>;

  /** Opens the workspace in this tab and lets the first count load. */
  async function openTab() {
    tab = mount(() => useInboxCount(teamId));
    await pass(0);
    vi.mocked(listTickets).mockClear();
    vi.mocked(listChannels).mockClear();
  }
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const inboxEvent = () => FakeSocket.event("tkt_1");
  function setHidden(hidden: boolean) {
    page.hidden = hidden;
    page.dispatchEvent(new Event("visibilitychange"));
  }
  function expectLoads(times: { tickets: number; channels: number }) {
    expect(listTickets).toHaveBeenCalledTimes(times.tickets);
    expect(listChannels).toHaveBeenCalledTimes(times.channels);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", page);
    vi.stubGlobal("WebSocket", FakeSocket);
    waiting = 1;
    teamId = "team_a";
    at.pathname = "/";
    vi.mocked(listTickets).mockImplementation(
      async () => ({ items: Array(waiting).fill(ticket) }) as never,
    );
    vi.mocked(listChannels).mockResolvedValue({ aiConfigured: false } as never);
  });
  afterEach(() => {
    tab.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("refreshes once for events that arrive together", async () => {
    await openTab();
    waiting = 2;
    inboxEvent();
    await pass(4);
    inboxEvent();
    await pass(245);
    expectLoads({ tickets: 0, channels: 0 });
    await pass(1);
    expectLoads({ tickets: 1, channels: 0 });
    expect(tab.output).toBe(2);
    await pass(1000);
    expectLoads({ tickets: 1, channels: 0 });
  });

  it("keeps refreshing while events never pause", async () => {
    await openTab();
    for (let ms = 0; ms < 900; ms += 100) {
      inboxEvent();
      await pass(100);
    }
    expectLoads({ tickets: 3, channels: 0 });
  });

  it("cancels a waiting refresh on unmount", async () => {
    await openTab();
    inboxEvent();
    tab.unmount();
    await pass(1000);
    expectLoads({ tickets: 0, channels: 0 });
  });

  it("drops the old team's waiting refresh when the team changes", async () => {
    await openTab();
    inboxEvent();
    teamId = "team_b";
    tab.update();
    await pass(1000);
    expectLoads({ tickets: 1, channels: 1 });
  });

  it("fetches nothing while hidden, then catches up once on return", async () => {
    await openTab();
    setHidden(true);
    waiting = 4;
    inboxEvent();
    inboxEvent();
    await pass(1000);
    expectLoads({ tickets: 0, channels: 0 });
    expect(tab.output).toBe(1);

    inboxEvent();
    setHidden(false);
    await pass(1000);
    expectLoads({ tickets: 1, channels: 1 });
    expect(tab.output).toBe(4);
  });

  it("skips a waiting refresh when the tab is hidden before it runs", async () => {
    await openTab();
    inboxEvent();
    await pass(100);
    setHidden(true);
    await pass(1000);
    expectLoads({ tickets: 0, channels: 0 });
    setHidden(false);
    await pass(1000);
    expectLoads({ tickets: 1, channels: 1 });
  });

  it("drops a count that was loading when the tab was hidden", async () => {
    await openTab();
    let finishOld = (_: unknown) => {};
    vi.mocked(listTickets).mockReturnValueOnce(
      new Promise((resolve) => (finishOld = resolve)) as never,
    );
    inboxEvent();
    await pass(250);
    setHidden(true);
    waiting = 3;
    setHidden(false);
    await pass(0);
    finishOld({ items: [ticket] });
    await pass(0);
    expectLoads({ tickets: 2, channels: 1 });
    expect(tab.output).toBe(3);
  });

  it("reloads channel settings at once on a page change", async () => {
    await openTab();
    at.pathname = "/contacts";
    tab.update();
    expectLoads({ tickets: 1, channels: 1 });
  });

  it("retries channel settings that failed to load, until they load", async () => {
    vi.mocked(listChannels).mockRejectedValueOnce(new Error("offline"));
    await openTab();
    expect(tab.output).toBe(1);
    // AI answers web chats, so none of them wait on the team.
    vi.mocked(listChannels).mockResolvedValue({
      aiConfigured: true,
      items: [{ channel: "web", autoReply: true }],
    } as never);
    inboxEvent();
    await pass(250);
    expectLoads({ tickets: 1, channels: 1 });
    expect(tab.output).toBe(0);
    inboxEvent();
    await pass(250);
    expectLoads({ tickets: 2, channels: 1 });
    expect(tab.output).toBe(0);
  });
});
