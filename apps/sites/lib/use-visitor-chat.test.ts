import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./rich-text", () => ({ loadRichText: vi.fn() }));
vi.mock("./follow-ticket", () => ({
  followTicket: vi.fn(({ reload }: { reload: () => void }) => {
    chatReload = reload;
    return () => undefined;
  }),
}));

import { loadRichText } from "./rich-text";
import { useVisitorChat } from "./use-visitor-chat";

let chatReload: () => void;
/** Settles the renderer load that the chat is waiting for. */
let settleLoad: (loaded: boolean) => void;
let chat: ReturnType<typeof useVisitorChat>;
let root: Root;

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const thread = (...texts: string[]) => ({
  messages: texts.map((text, index) => ({
    messageId: `tmsg_${index}`,
    createdAt: "2026-01-01T00:00:00.000Z",
    author: index % 2 ? "bot" : "requester",
    content: doc(text),
  })),
});

/** Requests in the order they were made, answered by the test. */
let requests: { url: string; answer: (body: unknown) => Promise<void> }[];
const messageRequests = () => requests.filter(({ url }) => url.includes("/messages"));

/** React only needs these from the DOM: the component renders nothing. */
function fakeDom(stored: string | null) {
  const target = { addEventListener() {}, removeEventListener() {} };
  const document = { ...target, nodeType: 9, hidden: false, activeElement: null };
  const parent = { postMessage: vi.fn() };
  const window = {
    ...target,
    parent,
    document,
    location: { hash: "", search: "" },
    HTMLIFrameElement: class {},
  };
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("localStorage", {
    getItem: () => stored,
    setItem() {},
    removeItem() {},
  });
  const container = { ...target, nodeType: 1, tagName: "DIV", ownerDocument: document };
  return { container: container as unknown as Element, parent };
}

async function openChat(stored: { id: string; token: string } | null) {
  const { container, parent } = fakeDom(stored && JSON.stringify(stored));
  root = createRoot(container);
  const Chat = () => {
    chat = useVisitorChat({
      apiBaseUrl: "http://api",
      teamId: "team_a",
      greeting: null,
    });
    return null;
  };
  await act(async () => root.render(createElement(Chat)));
  return {
    isReady: () =>
      parent.postMessage.mock.calls.some(([data]) => data.type === "frontlit:ready"),
  };
}

const settleRenderer = (loaded: boolean) => act(async () => settleLoad(loaded));

describe("useVisitorChat rich text", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const loading = new Promise<boolean>((resolve) => {
      settleLoad = resolve;
    });
    vi.mocked(loadRichText).mockReset().mockReturnValue(loading);
    requests = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: URL | string) =>
          new Promise((resolve) => {
            requests.push({
              url: String(url),
              answer: (body) =>
                act(async () =>
                  resolve({ ok: true, status: 200, json: async () => body }),
                ),
            });
          }),
      ),
    );
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("doesn't load the renderer for a new chat", async () => {
    const { isReady } = await openChat(null);
    expect(isReady()).toBe(true);
    expect(loadRichText).not.toHaveBeenCalled();
  });

  it("holds a stored chat, and ready, until the renderer has loaded", async () => {
    const { isReady } = await openChat({ id: "tkt_a", token: "t" });
    await messageRequests()[0].answer(thread("Hi", "Hello"));
    expect(chat.messages).toEqual([]);
    expect(isReady()).toBe(false);

    await settleRenderer(true);
    expect(chat.messages.map(({ content, doc }) => [content, doc])).toEqual([
      ["Hi", undefined],
      ["Hello", doc("Hello")],
    ]);
    expect(isReady()).toBe(true);
  });

  it("shows plain text when the renderer fails, and formats on the next load", async () => {
    const { isReady } = await openChat({ id: "tkt_a", token: "t" });
    await messageRequests()[0].answer(thread("Hi", "Hello"));
    await settleRenderer(false);
    expect(chat.messages[1]).toMatchObject({ content: "Hello", doc: undefined });
    expect(isReady()).toBe(true);

    vi.mocked(loadRichText).mockResolvedValue(true);
    await act(async () => chatReload());
    await messageRequests()[1].answer(thread("Hi", "Hello"));
    expect(chat.messages[1].doc).toEqual(doc("Hello"));
  });

  it("keeps a newer load when an older one waits longer for the renderer", async () => {
    await openChat({ id: "tkt_a", token: "t" });
    await messageRequests()[0].answer(thread("Hi", "Old"));
    // The older load is waiting; this one finds the renderer loaded.
    vi.mocked(loadRichText).mockResolvedValue(true);
    await act(async () => chatReload());
    await messageRequests()[1].answer(thread("Hi", "New"));
    expect(chat.messages[1].content).toBe("New");

    await settleRenderer(true);
    expect(chat.messages[1].content).toBe("New");
  });

  it("starts loading on send, holds the answer, then reloads the thread", async () => {
    await openChat(null);
    await act(async () => void chat.sendMessage("Hi"));
    expect(loadRichText).toHaveBeenCalledTimes(1);
    await requests[0].answer({
      outcome: "answered",
      answer: "Hello",
      answerContent: doc("Hello"),
      sources: [],
      escalate: false,
      conversationId: "tkt_a",
      conversationToken: "t",
    });
    expect(chat.isSending).toBe(true);
    expect(chat.messages.map(({ content }) => content)).toEqual(["Hi"]);

    await settleRenderer(true);
    expect(chat.isSending).toBe(false);
    expect(chat.messages[1].doc).toEqual(doc("Hello"));
    expect(messageRequests()).toHaveLength(1);
  });

  it("keeps a message being sent while a load waits for the renderer", async () => {
    await openChat({ id: "tkt_a", token: "t" });
    await messageRequests()[0].answer(thread("Hi", "Hello"));
    await act(async () => void chat.sendMessage("More"));
    await settleRenderer(true);
    expect(chat.messages.map(({ content }) => content)).toEqual(["More"]);
  });
});
