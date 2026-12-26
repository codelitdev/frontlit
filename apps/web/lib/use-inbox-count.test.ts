import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listChannels, listTickets } from "./api";
import { useInboxCount } from "./use-inbox-count";
import { useInboxLive } from "./use-inbox-live";

// There is no DOM renderer in this workspace: effects run at once, and the
// last state set is what the next render would show.
const state = vi.hoisted(() => ({ last: undefined as unknown }));
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useRef: (current: unknown) => ({ current }),
  useState: () => [null, (value: unknown) => (state.last = value)],
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("./api", () => ({ listTickets: vi.fn(), listChannels: vi.fn() }));
vi.mock("./use-inbox-live", () => ({ useInboxLive: vi.fn() }));

const ticket = { status: "open", channel: "web", aiState: null, thread: null };

describe("the inbox count", () => {
  let page: EventTarget & { hidden: boolean };
  let waiting: number;

  /** Opens the workspace in this tab and lets the first count load. */
  async function openTab() {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- React is mocked
    useInboxCount("team_a");
    await settle();
    vi.mocked(listTickets).mockClear();
    vi.mocked(listChannels).mockClear();
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const inboxEvent = () => vi.mocked(useInboxLive).mock.lastCall![0]("tkt_1");
  function setHidden(hidden: boolean) {
    page.hidden = hidden;
    page.dispatchEvent(new Event("visibilitychange"));
  }
  function expectRefreshes(times: number) {
    expect(listTickets).toHaveBeenCalledTimes(times);
    expect(listChannels).toHaveBeenCalledTimes(times);
  }

  beforeEach(() => {
    page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", page);
    waiting = 1;
    vi.mocked(listTickets).mockImplementation(
      async () => ({ items: Array(waiting).fill(ticket) }) as never,
    );
    vi.mocked(listChannels).mockResolvedValue({ aiConfigured: false } as never);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("refreshes on every event while the tab is visible", async () => {
    await openTab();
    waiting = 2;
    inboxEvent();
    await settle();
    expectRefreshes(1);
    expect(state.last).toEqual({ teamId: "team_a", count: 2 });
    inboxEvent();
    expectRefreshes(2);
  });

  it("fetches nothing while hidden, then catches up once on return", async () => {
    await openTab();
    setHidden(true);
    waiting = 4;
    inboxEvent();
    inboxEvent();
    inboxEvent();
    await settle();
    expectRefreshes(0);
    expect(state.last).toEqual({ teamId: "team_a", count: 1 });

    setHidden(false);
    await settle();
    expectRefreshes(1);
    expect(state.last).toEqual({ teamId: "team_a", count: 4 });
  });

  it("drops a count that was loading when the tab was hidden", async () => {
    await openTab();
    let finishOld = (_: unknown) => {};
    vi.mocked(listTickets).mockReturnValueOnce(
      new Promise((resolve) => (finishOld = resolve)) as never,
    );
    inboxEvent();
    setHidden(true);
    waiting = 3;
    inboxEvent();
    setHidden(false);
    await settle();
    finishOld({ items: [ticket] });
    await settle();
    expectRefreshes(2);
    expect(state.last).toEqual({ teamId: "team_a", count: 3 });
  });
});
