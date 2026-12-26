"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { playChime } from "./chime";
import { followTicket } from "./follow-ticket";
import { loadRichText } from "./rich-text";
import { uploadChatFile, type ChatAttachment } from "./upload-chat-file";

export type { ChatAttachment };

export interface ChatSource {
  documentId: string;
  slug: string;
  title: string | null;
  anchor: string | null;
  kind?: "blog" | "doc" | "changelog" | "page" | "api-operation";
  /** Absolute URL on the team's site; the widget's own host can't serve it. */
  url?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Rich text (TipTap JSON) of a reply from the team or the AI. Set only
   * once the renderer has loaded; until then `content` is shown. */
  doc?: unknown;
  author?: "requester" | "agent" | "bot" | "system";
  sources?: ChatSource[];
  /** Visitor's rating of a persisted bot answer. */
  feedback?: "up" | "down" | null;
  escalate?: boolean;
  /** Local-only error bubble (not from the server). */
  error?: boolean;
  /** On a send error: the question to send again with Retry. */
  retry?: string;
  notice?: boolean;
  attachments?: ChatAttachment[];
}

interface Conversation {
  id: string;
  token: string;
}

interface ThreadMessage {
  messageId: string;
  createdAt: string;
  author: "requester" | "agent" | "bot" | "system";
  content: unknown;
  attachments?: ChatAttachment[];
  sources?: ChatSource[];
  feedback?: "up" | "down" | null;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!content || typeof content !== "object") return "";
  const value = content as Record<string, unknown>;
  const ownText = typeof value.text === "string" ? value.text : "";
  const childText = Array.isArray(value.content)
    ? value.content.map(extractText).join("")
    : "";
  return `${ownText}${childText}`;
}

/** The in-app support session token the embed loader puts in this
 * iframe's URL fragment (docs/embedded-support.md §6.3), or null. */
function sessionTokenFromHash(): string | null {
  if (typeof window === "undefined") return null;
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
  return token || null;
}

const SESSION_EXPIRED =
  "This support session has expired. Close the chat and open Help again.";

function newId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Tells the loader on the host page how many replies are unread and what
 * the latest says, for the launcher badge, preview and tab title. */
function postUnread(count: number, preview: { text: string; author: string } | null) {
  if (window.parent === window) return;
  window.parent.postMessage({ type: "frontlit:unread", count, preview }, "*");
}

/** Replies (bot or teammate) the requester has not had on screen. The
 * server keeps when they last read the thread. */
function unreadReplies(messages: ThreadMessage[], lastReadAt: string | null) {
  let since = lastReadAt ? Date.parse(lastReadAt) : null;
  if (since === null) {
    // Never read (older chats): count what came after their last message.
    const lastOwn = messages.findLast((message) => message.author === "requester");
    since = lastOwn ? Date.parse(lastOwn.createdAt) : 0;
  }
  return messages.filter(
    (message) =>
      (message.author === "agent" || message.author === "bot") &&
      Date.parse(message.createdAt) > since,
  );
}

function awaitingReplyNotice(): ChatMessage {
  return {
    id: newId("notice"),
    role: "assistant",
    author: "bot",
    notice: true,
    content: "Message sent — a teammate will reply here",
  };
}

/**
 * Visitor chat conversation state for the public widget / embed panel.
 * Persists as a chatbot ticket so agents can reply from the shared inbox.
 *
 * Two modes:
 * - Anonymous: the conversation is remembered in localStorage.
 * - In-app support session (`#token=` in the URL): identity comes from the
 *   host app's server; the conversation lives in memory only, so it can't
 *   leak to the next person on a shared computer (§6.3).
 */
export function useVisitorChat({
  apiBaseUrl,
  teamId,
  greeting,
}: {
  apiBaseUrl: string;
  teamId: string;
  greeting: string | null;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    greeting
      ? [
          {
            id: "greeting",
            role: "assistant",
            content: greeting,
            author: "bot",
          },
        ]
      : [],
  );
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isHydrating, setIsHydrating] = useState(false);
  /** The first screen is settled: a stored chat has loaded, or there is
   * none. The loader shows the panel only then, so nothing flashes. */
  const [ready, setReady] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<ChatAttachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const storageKey = useMemo(
    () => `chat:${apiBaseUrl}:${teamId}`,
    [apiBaseUrl, teamId],
  );
  const sessionToken = useMemo(() => sessionTokenFromHash(), []);
  /** A person has the conversation, so "Talk to a human" is no longer offered. */
  const [humanHandling, setHumanHandling] = useState(false);
  const [escalating, setEscalating] = useState(false);
  /** The email card for passing to a person is open (anonymous chats). */
  const [askingEmail, setAskingEmail] = useState(false);
  /** The email an anonymous visitor left for the team's reply. */
  const [replyEmail, setReplyEmail] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  /** Remembers the conversation: localStorage for anonymous chats, memory
   * only for session chats. */
  const rememberConversation = useCallback(
    (next: Conversation | null) => {
      setConversation(next);
      if (sessionToken) return;
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    },
    [sessionToken, storageKey],
  );

  const expireSession = useCallback(() => {
    setSessionExpired(true);
    setMessages((prev) => [
      ...prev.filter((message) => message.id !== "session-expired"),
      {
        id: "session-expired",
        role: "assistant",
        content: SESSION_EXPIRED,
        error: true,
      },
    ]);
  }, []);

  const listRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isSendingRef = useRef(false);
  const stickToBottomRef = useRef(true);
  /** The panel is showing. The loader starts it hidden (`?preload=1`) for an
   * ongoing chat and tells it when it is opened or closed. */
  const panelOpenRef = useRef(true);
  /** Unread replies last reported, to chime only when a new one arrives
   * (-1 until the first load: replies already waiting don't chime). */
  const unreadRef = useRef(-1);

  /** The thread is on screen: mark it read on the server. */
  const markRead = useCallback(
    (current: Conversation) => {
      void fetch(`${apiBaseUrl}/public/${teamId}/tickets/${current.id}/read`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: current.token }),
      }).catch(() => undefined);
    },
    [apiBaseUrl, teamId],
  );

  /** Applies the server's unread replies: read them if the chat is in
   * view; otherwise chime for new ones and tell the loader. */
  const settleUnread = useCallback(
    (current: Conversation, unread: ThreadMessage[]) => {
      let count = unread.length;
      if (count > 0 && panelOpenRef.current && !document.hidden) {
        markRead(current);
        count = 0;
      }
      if (unreadRef.current >= 0 && count > unreadRef.current) playChime();
      if (count !== unreadRef.current || count > 0) {
        const latest = unread.at(-1);
        postUnread(
          count,
          count && latest
            ? {
                text: extractText(latest.content).slice(0, 140),
                author: latest.author === "agent" ? "Support" : "Assistant",
              }
            : null,
        );
      }
      unreadRef.current = count;
    },
    [markRead],
  );
  const lastUnreadRef = useRef<{
    current: Conversation;
    unread: ThreadMessage[];
  } | null>(null);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollHeight;
    if (behavior === "smooth") {
      el.scrollTo({ top, behavior: "smooth" });
    } else {
      el.scrollTop = top;
    }
    requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    });
  }, []);

  useEffect(() => {
    isSendingRef.current = isSending;
    if (!isSending) {
      inputRef.current?.focus();
    }
  }, [isSending]);

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  };

  // Loads can overlap. `lastLoadedAt` is 0 unless the latest one succeeded.
  const loadsRef = useRef({ started: 0, shown: 0, lastLoadedAt: 0 });

  const loadConversation = useCallback(
    async (current: Conversation) => {
      const loads = loadsRef.current;
      const load = ++loads.started;
      loads.lastLoadedAt = 0;
      if (isSendingRef.current) return;
      // A stored chat nearly always has a reply to format.
      void loadRichText();

      const url = new URL(
        `${apiBaseUrl}/public/${teamId}/tickets/${current.id}/messages`,
      );
      url.searchParams.set("token", current.token);
      const response = await fetch(url, { cache: "no-store" });
      if (response.status === 401 || response.status === 404) {
        rememberConversation(null);
        setHumanHandling(false);
        setMessages(
          greeting
            ? [
                {
                  id: "greeting",
                  role: "assistant",
                  content: greeting,
                  author: "bot",
                },
              ]
            : [],
        );
        return;
      }
      if (!response.ok) return;

      const thread = (await response.json()) as {
        messages: ThreadMessage[];
        requesterLastReadAt?: string | null;
        humanHandling?: boolean;
      };
      const formatted = thread.messages.some(
        ({ author }) => author === "agent" || author === "bot",
      );
      const canFormat = formatted && (await loadRichText());
      // A slow load must not replace a newer one, or a message being sent.
      if (load < loads.shown || isSendingRef.current) return;
      loads.shown = load;
      if (load === loads.started) loads.lastLoadedAt = Date.now();
      setHumanHandling(Boolean(thread.humanHandling));
      const next: ChatMessage[] = thread.messages.map((message) => ({
        id: message.messageId,
        role: (message.author === "requester" ? "user" : "assistant") as
          | "user"
          | "assistant",
        author: message.author,
        content: extractText(message.content),
        doc: canFormat && message.author !== "requester" ? message.content : undefined,
        attachments: message.attachments ?? [],
        sources: message.sources ?? [],
        feedback: message.feedback ?? null,
      }));

      const unread = unreadReplies(thread.messages, thread.requesterLastReadAt ?? null);
      lastUnreadRef.current = { current, unread };
      settleUnread(current, unread);

      if (next.length === 0 && greeting) {
        setMessages([
          {
            id: "greeting",
            role: "assistant",
            content: greeting,
            author: "bot",
          },
        ]);
        return;
      }
      // Nothing has answered the latest message yet (no AI, or it handed
      // off): keep saying so, or the reload would drop the "sent" notice.
      if (next.at(-1)?.role === "user") {
        next.push({ ...awaitingReplyNotice(), id: "awaiting-reply" });
      }
      setMessages(next);
    },
    [apiBaseUrl, greeting, rememberConversation, settleUnread, teamId],
  );

  // Hidden on load when the loader preloads it; then follow open/close.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("preload")) {
      panelOpenRef.current = false;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data as { type?: string; open?: boolean } | null;
      if (data?.type !== "frontlit:panel") return;
      panelOpenRef.current = Boolean(data.open);
      if (data.open) inputRef.current?.focus();
      const last = lastUnreadRef.current;
      if (data.open && last) settleUnread(last.current, last.unread);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [settleUnread]);

  // Session chat: resume the requester's open ticket, or start blank with
  // the host app's prefilled message. Nothing is created until they send.
  useEffect(() => {
    if (!sessionToken) return;
    let cancelled = false;
    void (async () => {
      const response = await fetch(
        `${apiBaseUrl}/public/${teamId}/support-sessions/open`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: sessionToken }),
        },
      ).catch(() => null);
      if (cancelled) return;
      if (!response || response.status === 401 || !response.ok) {
        if (response?.status === 401) expireSession();
        setReady(true);
        return;
      }
      const opened = (await response.json()) as {
        ticket: { ticketId: string; accessToken: string } | null;
        prefill: string | null;
      };
      if (cancelled) return;
      if (opened.ticket) {
        setIsHydrating(true);
        setConversation({
          id: opened.ticket.ticketId,
          token: opened.ticket.accessToken,
        });
        return;
      }
      if (opened.prefill) setInput((current) => current || opened.prefill!);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, expireSession, sessionToken, teamId]);

  useEffect(() => {
    if (sessionToken) return;
    const stored = localStorage.getItem(storageKey);
    try {
      const parsed = stored ? (JSON.parse(stored) as Conversation) : null;
      if (parsed?.id && parsed.token) {
        setIsHydrating(true);
        setConversation(parsed);
        return;
      }
    } catch {
      localStorage.removeItem(storageKey);
    }
    setReady(true);
  }, [sessionToken, storageKey]);

  // Tell the embed loader the panel can be shown. Not in a frame callback:
  // browsers pause those in a hidden cross-origin iframe.
  useEffect(() => {
    if (ready && window.parent !== window) {
      window.parent.postMessage({ type: "frontlit:ready" }, "*");
    }
  }, [ready]);

  // Tell the embed loader whether this visitor has an ongoing chat, so later
  // page loads can start the chat hidden and still notice replies. Session
  // chats live in memory only, so they never ask for that.
  useEffect(() => {
    if (sessionToken || window.parent === window) return;
    window.parent.postMessage(
      { type: "frontlit:conversation", active: Boolean(conversation) },
      "*",
    );
  }, [conversation, sessionToken]);

  useEffect(() => {
    if (!conversation) return;
    let cancelled = false;
    void (async () => {
      await loadConversation(conversation).catch(() => undefined);
      if (cancelled) return;
      setIsHydrating(false);
      setReady(true);
    })();
    const streamUrl = new URL(`${apiBaseUrl.replace(/^http/, "ws")}/public/stream`);
    streamUrl.searchParams.set("teamId", teamId);
    streamUrl.searchParams.set("ticketId", conversation.id);
    const stopFollowing = followTicket({
      streamUrl,
      token: conversation.token,
      reload: () => void loadConversation(conversation),
      lastLoadedAt: () => loadsRef.current.lastLoadedAt,
    });
    const onVisible = () => {
      if (!document.hidden) void loadConversation(conversation);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      stopFollowing();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [apiBaseUrl, conversation, loadConversation, teamId]);

  /** Sends what's in the composer, or `text` when given (a starter question,
   * or "Ask AI about …" from the Docs tab). `text` leaves the composer and
   * any pending files alone. */
  const sendMessage = async (text?: string) => {
    const direct = text !== undefined;
    const question = (direct ? text : input).trim();
    const files = direct ? [] : pendingFiles;
    if ((!question && files.length === 0) || isSending || attaching) return;
    if (sessionExpired) return;

    const userMessage: ChatMessage = {
      id: newId("local"),
      role: "user",
      content: question,
      author: "requester",
    };
    stickToBottomRef.current = true;
    setMessages((prev) => [...prev, userMessage]);
    setIsSending(true);
    void loadRichText();
    if (!direct) {
      setInput("");
      if (inputRef.current) inputRef.current.style.height = "auto";
    }

    // Reloaded from the server after a successful send only: on a failure
    // the reload would drop the visitor's message and the Retry with it.
    let latest: Conversation | null = null;
    try {
      const res = await fetch(`${apiBaseUrl}/public/${teamId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: question,
          attachmentIds: files.map((file) => file.attachmentId),
          ...(conversation
            ? {
                conversationId: conversation.id,
                conversationToken: conversation.token,
              }
            : sessionToken
              ? { sessionToken }
              : {}),
        }),
      });
      if (res.status === 401 && !conversation && sessionToken) {
        expireSession();
        return;
      }
      if (!res.ok) throw new Error(`Chat failed (${res.status})`);
      const body = (await res.json()) as {
        outcome?: "answered" | "human_only" | "escalated";
        answer: string | null;
        answerContent?: unknown;
        sources: ChatSource[];
        escalate: boolean;
        conversationId: string;
        conversationToken: string;
      };
      // Before any state changes: they must land together, because the thread
      // reloads when the conversation is set, and not during a send.
      const canFormat = Boolean(body.answerContent) && (await loadRichText());
      const nextConversation = {
        id: body.conversationId,
        token: body.conversationToken,
      };
      latest = nextConversation;
      rememberConversation(nextConversation);
      if (!direct) setPendingFiles([]);
      const handedOff = body.outcome === "escalated" || body.escalate;
      if (handedOff) setHumanHandling(true);
      // The assistant passed it on: ask an anonymous visitor where the team
      // can reach them.
      if (handedOff && !sessionToken && !replyEmail) setAskingEmail(true);
      if (body.answer) {
        setMessages((prev) => [
          ...prev,
          {
            id: newId("bot"),
            role: "assistant",
            author: "bot",
            content: body.answer as string,
            doc: canFormat ? body.answerContent : undefined,
            sources: body.sources,
            escalate: body.outcome === "escalated" || body.escalate,
          },
        ]);
      } else {
        setMessages((prev) => [...prev, awaitingReplyNotice()]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: newId("err"),
          role: "assistant",
          content: "Couldn't send. Check your connection and try again.",
          error: true,
          retry: question || undefined,
        },
      ]);
    } finally {
      setIsSending(false);
      // Replace the optimistic bubbles with the persisted thread.
      if (latest) void loadConversation(latest).catch(() => undefined);
    }
  };

  /** Sends a failed question again, in place of its error. */
  const retryMessage = (errorId: string) => {
    const index = messages.findIndex((message) => message.id === errorId);
    const failed = messages[index];
    if (!failed?.retry || isSending) return;
    const question = failed.retry;
    const before = messages[index - 1];
    const drop = new Set([errorId]);
    if (before?.role === "user" && before.content === question) drop.add(before.id);
    setMessages((prev) => prev.filter((message) => !drop.has(message.id)));
    void sendMessage(question);
  };

  /** Starts over: the next message opens a new ticket, and the old one stays
   * open in the team's inbox. Not for session chats, where the requester's
   * one open ticket is deliberately reopened. */
  const startNewConversation = () => {
    if (sessionToken || isSending) return;
    rememberConversation(null);
    setHumanHandling(false);
    setAskingEmail(false);
    setReplyEmail(null);
    setPendingFiles([]);
    setInput("");
    unreadRef.current = -1;
    lastUnreadRef.current = null;
    postUnread(0, null);
    setMessages(
      greeting
        ? [{ id: "greeting", role: "assistant", content: greeting, author: "bot" }]
        : [],
    );
    inputRef.current?.focus();
  };

  /** Thumbs up/down on a persisted bot answer. Optimistic; reverts on failure. */
  const rateMessage = async (messageId: string, rating: "up" | "down") => {
    if (!conversation) return;
    const previous = messages.find((message) => message.id === messageId)?.feedback;
    const apply = (feedback: "up" | "down" | null | undefined) =>
      setMessages((prev) =>
        prev.map((message) =>
          message.id === messageId ? { ...message, feedback } : message,
        ),
      );
    apply(rating);
    try {
      const res = await fetch(`${apiBaseUrl}/public/${teamId}/chat/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          conversationId: conversation.id,
          conversationToken: conversation.token,
          messageId,
          rating,
        }),
      });
      if (!res.ok) throw new Error(`Feedback failed (${res.status})`);
    } catch {
      apply(previous);
    }
  };

  /** Hands the chat to the team without asking the AI, with the email an
   * anonymous visitor left, if any. True when it went through. */
  const escalate = async (email?: string) => {
    if (!conversation || escalating) return false;
    setEscalating(true);
    try {
      const res = await fetch(
        `${apiBaseUrl}/public/${teamId}/tickets/${conversation.id}/escalate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            token: conversation.token,
            ...(email ? { email } : {}),
          }),
        },
      );
      if (!res.ok) return false;
      setHumanHandling(true);
      stickToBottomRef.current = true;
      await loadConversation(conversation);
      return true;
    } catch {
      // Network error: the button stays, so the visitor can try again.
      return false;
    } finally {
      setEscalating(false);
    }
  };

  /** "Talk to a person": an anonymous visitor is asked for their email
   * first; a signed-in user is passed on straight away. */
  const talkToHuman = async () => {
    if (sessionToken || replyEmail) {
      await escalate();
      return;
    }
    stickToBottomRef.current = true;
    setAskingEmail(true);
  };

  /** "Send to the team" on the email card. */
  const sendToTeam = async (email: string) => {
    const trimmed = email.trim();
    if (!(await escalate(trimmed || undefined))) return false;
    if (trimmed) setReplyEmail(trimmed);
    setAskingEmail(false);
    return true;
  };

  const onInputChange = (value: string) => {
    setInput(value);
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  };

  async function attachFiles(list: FileList | null) {
    if (!list?.length || attaching) return;
    setAttaching(true);
    try {
      let conversationId = conversation?.id;
      let conversationToken = conversation?.token;
      const added: ChatAttachment[] = [];
      for (const file of Array.from(list).slice(0, 5)) {
        const uploaded = await uploadChatFile({
          apiBaseUrl,
          teamId,
          file,
          conversationId,
          conversationToken,
          sessionToken,
        });
        conversationId = uploaded.conversationId;
        conversationToken = uploaded.conversationToken;
        added.push(uploaded.attachment);
      }
      if (conversationId && conversationToken) {
        rememberConversation({ id: conversationId, token: conversationToken });
      }
      setPendingFiles((current) => [...current, ...added].slice(0, 5));
    } finally {
      setAttaching(false);
    }
  }

  const canSend =
    (Boolean(input.trim()) || pendingFiles.length > 0) &&
    !isSending &&
    !attaching &&
    !sessionExpired;

  /** True once the visitor has more than a greeting (or is mid-reply). */
  const hasThread =
    isSending ||
    messages.some(
      (m) =>
        m.role === "user" || m.error || (m.role === "assistant" && m.id !== "greeting"),
    );

  return {
    messages,
    input,
    isSending,
    isHydrating,
    ready,
    /** A person has the chat (asked for, handed off, or taken over). */
    humanHandling,
    canSend,
    hasThread,
    conversation,
    /** Offer "Talk to a human" once there is a conversation to hand over. */
    canTalkToHuman: Boolean(conversation) && !humanHandling && !isSending,
    escalating,
    talkToHuman,
    askingEmail,
    replyEmail,
    sendToTeam,
    keepChatting: () => setAskingEmail(false),
    pendingFiles,
    attaching,
    attachFiles,
    removePendingFile: (attachmentId: string) =>
      setPendingFiles((current) =>
        current.filter((file) => file.attachmentId !== attachmentId),
      ),
    listRef,
    bottomRef,
    inputRef,
    stickToBottomRef,
    scrollToBottom,
    onListScroll,
    sendMessage,
    retryMessage,
    startNewConversation,
    /** Opened for a signed-in user of the host app (support session). */
    isSession: Boolean(sessionToken),
    rateMessage,
    setInput: onInputChange,
    rawSetInput: setInput,
  };
}
