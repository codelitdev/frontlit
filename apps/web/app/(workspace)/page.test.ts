import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InboxAlerts } from "@/components/workspace/inbox-alerts";
import { RequesterDetails } from "@/components/workspace/requester-details";
import { getTicket, listTickets, replyToTicket } from "@/lib/api";
import { playChime } from "@/lib/chime";
import { FakeSocket, mount } from "@/test/hooks";
import InboxPage from "./page";

vi.mock("react", async (original) => ({
  ...(await original<object>()),
  ...(await import("@/test/hooks")),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/public-config", () => ({
  useApiPublicUrl: () => "http://localhost:4000",
}));
vi.mock("@/lib/api", () => ({
  getChatbotSettings: vi.fn(async () => ({ name: "Assistant" })),
  listChannels: vi.fn(async () => ({ aiConfigured: false })),
  listTickets: vi.fn(),
  getTicket: vi.fn(),
  replyToTicket: vi.fn(),
}));
vi.mock("@/lib/use-medialit", () => ({ useMediaLit: () => ({ uploadFile: vi.fn() }) }));
vi.mock("@/lib/web-push", () => ({
  pushPublicKey: async () => null,
  pushSupported: () => false,
  needsHomeScreenInstall: () => false,
}));
vi.mock("@/lib/chime", () => ({ playChime: vi.fn(), isChimeMuted: () => false }));
vi.mock("@/components/workspace/breadcrumb-context", () => ({
  useSetBreadcrumb: vi.fn(),
}));
vi.mock("@/components/workspace/workspace-access", () => ({
  useWorkspaceAccess: () => ({ currentTeamId: "team_a", currentTeam: null }),
}));

const summary = (ticketId: string) => ({
  ticketId,
  status: "open",
  channel: "web",
  source: "chatbot",
  requesterName: ticketId,
  lastMessageAt: null,
});
const thread = (ticketId: string, subject = "") =>
  ({ ...summary(ticketId), subject, messages: [], toolCalls: [] }) as never;

type Props = Record<string, any>;

/** The first element in the rendered page that matches. */
function find(
  node: unknown,
  match: (element: ReactElement<Props>) => boolean,
): ReactElement<Props> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
  }
  if (!isValidElement<Props>(node)) return undefined;
  return match(node) ? node : find(node.props.children, match);
}

describe("live updates in the inbox", () => {
  let inbox: ReturnType<typeof mount>;

  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const shown = () =>
    find(inbox.output, (element) => element.type === RequesterDetails)?.props.ticket;
  const open = (ticketId: string) =>
    find(inbox.output, (element) => element.key === ticketId)!.props.onClick();
  const replyBox = () =>
    find(inbox.output, (element) => element.type === "textarea")!.props;
  const send = () =>
    find(
      inbox.output,
      (element) => element.props["aria-label"] === "Send reply",
    )!.props.onClick();

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { hidden: false, title: "Inbox" }),
    );
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.mocked(listTickets).mockResolvedValue({
      items: [summary("tkt_a"), summary("tkt_b")],
    } as never);
    vi.mocked(getTicket).mockImplementation(async (ticketId) => thread(ticketId));
    inbox = mount(() => InboxPage());
    await pass(0);
    expect(shown().ticketId).toBe("tkt_a");
    vi.mocked(listTickets).mockClear();
    vi.mocked(getTicket).mockClear();
    vi.mocked(playChime).mockClear();
  });
  afterEach(() => {
    inbox.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reloads the open conversation when another one changes right after it", async () => {
    FakeSocket.event("tkt_a");
    await pass(4);
    FakeSocket.event("tkt_b");
    await pass(250);
    expect(listTickets).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getTicket).mock.calls).toEqual([["tkt_a"]]);
  });

  it("reloads the conversation open when the window ends", async () => {
    FakeSocket.event("tkt_a");
    FakeSocket.event("tkt_b");
    open("tkt_b");
    await pass(0);
    vi.mocked(getTicket).mockClear();
    await pass(250);
    expect(vi.mocked(getTicket).mock.calls).toEqual([["tkt_b"]]);
  });

  it("leaves the conversation alone while a reply is being sent", async () => {
    vi.mocked(replyToTicket).mockReturnValue(new Promise(() => {}));
    FakeSocket.event("tkt_a");
    replyBox().onChange({ target: { value: "Hi" } });
    send();
    await pass(250);
    expect(listTickets).toHaveBeenCalledTimes(1);
    expect(getTicket).not.toHaveBeenCalled();
  });

  it("keeps refreshing in a hidden tab", async () => {
    (document as { hidden: boolean }).hidden = true;
    FakeSocket.event("tkt_a");
    await pass(250);
    expect(listTickets).toHaveBeenCalledTimes(1);
    expect(getTicket).toHaveBeenCalledTimes(1);
  });

  it("cancels a waiting refresh when the inbox closes", async () => {
    FakeSocket.event("tkt_a");
    inbox.unmount();
    await pass(1000);
    expect(listTickets).not.toHaveBeenCalled();
  });

  it("ignores a late response for a conversation that is no longer open", async () => {
    let finish = (_: never) => {};
    vi.mocked(getTicket).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve as never)),
    );
    FakeSocket.event("tkt_a");
    await pass(250);
    open("tkt_b");
    await pass(0);
    finish(thread("tkt_a", "late"));
    await pass(0);
    expect(shown().ticketId).toBe("tkt_b");

    vi.mocked(replyToTicket).mockResolvedValue(thread("tkt_b"));
    replyBox().onChange({ target: { value: "Hi" } });
    send();
    expect(vi.mocked(replyToTicket).mock.lastCall![0]).toBe("tkt_b");
    await pass(0);
  });

  it("chimes at once for every customer message", async () => {
    const alerts = mount(() => InboxAlerts());
    const message = { from: "Sam", preview: "Hello" };
    FakeSocket.event("tkt_a", message);
    expect(playChime).toHaveBeenCalledTimes(1);
    await pass(4);
    FakeSocket.event("tkt_b", message);
    expect(playChime).toHaveBeenCalledTimes(2);
    alerts.unmount();
  });
});
