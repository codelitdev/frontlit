"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChatMessageList } from "@/components/chat-message-list";
import { PaperclipIcon, SpinnerIcon } from "@/components/chat-icons";
import { useVisitorChat } from "@/lib/use-visitor-chat";
import {
  chatThemeStyleTag,
  resolveChatAccentColors,
  resolveSiteTheme,
} from "@/lib/site-theme";
import { SiteThemeProvider, useSiteThemeStyle } from "@/lib/site-theme-context";
import { Badge, Caption, Tabs } from "@frontlit/page-builder/primitives/server";
import {
  ChatEmailCard,
  ChatFooter,
  ChatHeader,
  ChatWelcome,
} from "@/components/chat-chrome";
import { BookOpen, MessageCircle } from "lucide-react";
import { ChatDocsView, type DocsPageRef } from "@/components/chat-docs-view";
import type { ChatDocsSection } from "@/lib/chat-docs";

/** Asks the embed loader (apps/sites/embed/chat.ts) to close the panel. It
 * hides the iframe, which keeps polling so a reply can mark the launcher. */
function requestClose() {
  window.parent?.postMessage({ type: "frontlit:close" }, "*");
}

function AttachControl({
  attaching,
  disabled,
  accent,
  onFiles,
}: {
  attaching: boolean;
  disabled: boolean;
  accent: string;
  onFiles: (files: FileList | null) => void;
}) {
  return (
    <label
      className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted ${disabled ? "pointer-events-none opacity-50" : ""}`}
    >
      <input
        type="file"
        multiple
        className="hidden"
        disabled={disabled}
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = "";
        }}
      />
      {attaching ? (
        <SpinnerIcon className="h-4 w-4 animate-spin" color={accent} />
      ) : (
        <PaperclipIcon className="h-4 w-4" />
      )}
      <span className="sr-only">{attaching ? "Uploading file" : "Attach a file"}</span>
    </label>
  );
}

/** Files waiting to go with the next message; clicking one removes it. */
function PendingFileChips({
  files,
  onRemove,
}: {
  files: { attachmentId: string; fileName: string }[];
  onRemove: (attachmentId: string) => void;
}) {
  const theme = useSiteThemeStyle();
  if (files.length === 0) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {files.map((file) => (
        <button
          key={file.attachmentId}
          type="button"
          aria-label={`Remove ${file.fileName}`}
          className="max-w-full"
          onClick={() => onRemove(file.attachmentId)}
        >
          <Badge
            theme={theme}
            variant="outline"
            className="max-w-full gap-1 bg-muted font-normal text-muted-foreground"
          >
            <PaperclipIcon className="h-3 w-3 shrink-0" />
            <span className="truncate">{file.fileName} ×</span>
          </Badge>
        </button>
      ))}
    </div>
  );
}

/**
 * The chat widget's actual UI, served at `embed.<domain>/<teamId>/chat` and
 * iframed by the embed loader (apps/sites/embed/chat.ts) on hosted and
 * external sites alike (docs/embedded-support.md §6.3).
 *
 * - `layout="panel"` — classic full chat chrome (header + messages + composer).
 * - `layout="docked"` — bottom text field is the composer; a floating message
 *   sheet opens above it when the visitor focuses/types (text-input variant).
 */
export function ChatPanel({
  apiBaseUrl,
  teamId,
  name,
  greeting,
  accentColor,
  themeId = null,
  themeStyle = null,
  layout = "panel",
  placeholder = "Ask a question…",
  inputRadius = "full",
  inputWidth = "md",
  docsNav = [],
  siteOrigin = "",
  siteHosts = [],
  starterQuestions = [],
  aiAnswers = false,
}: {
  apiBaseUrl: string;
  teamId: string;
  name: string;
  greeting: string | null;
  accentColor: string | null;
  themeId?: string | null;
  themeStyle?: Record<string, unknown> | null;
  layout?: "panel" | "docked";
  placeholder?: string;
  inputRadius?: "none" | "sm" | "md" | "lg" | "full";
  inputWidth?: "sm" | "md" | "lg";
  /** The team's docs navigation. Empty when it has no published docs, and
   * then the widget shows no tabs (docs/chat-widget-docs.md §4). */
  docsNav?: ChatDocsSection[];
  /** The team site's origin and hosts, for docs links. */
  siteOrigin?: string;
  siteHosts?: string[];
  /** Questions the team wrote, offered on a new conversation. */
  starterQuestions?: string[];
  /** AI auto-reply is on for the chat: the widget says answers come from AI. */
  aiAnswers?: boolean;
}) {
  const theme = useMemo(
    () => resolveSiteTheme(themeId, themeStyle),
    [themeId, themeStyle],
  );
  const themeCss = useMemo(
    () => chatThemeStyleTag(theme, "[data-chat-panel]"),
    [theme],
  );
  const accent = useMemo(
    () => resolveChatAccentColors(accentColor, theme),
    [accentColor, theme],
  );

  const chat = useVisitorChat({ apiBaseUrl, teamId, greeting });
  const {
    messages,
    input,
    isSending,
    isHydrating,
    canSend,
    hasThread,
    listRef,
    bottomRef,
    inputRef,
    stickToBottomRef,
    scrollToBottom,
    onListScroll,
    sendMessage,
    setInput,
    pendingFiles,
    attaching,
    attachFiles,
    removePendingFile,
  } = chat;

  const hasDocs = docsNav.length > 0;
  /** 0 = Chat, 1 = Docs. Each tab keeps its place while the other shows. */
  const [tab, setTab] = useState(0);
  const [docsQuery, setDocsQuery] = useState("");
  const [docsPage, setDocsPage] = useState<DocsPageRef | null>(null);

  const askAi = (question: string) => {
    setTab(0);
    setSheetPinned(true);
    void sendMessage(question);
  };
  const startOver = () => {
    chat.startNewConversation();
    setTab(0);
    setDocsPage(null);
  };
  const openDocFromChat = (slug: string, anchor: string | null) => {
    setDocsPage({ slug, anchor, from: "chat" });
    setTab(1);
  };
  const closeDocsPage = () => {
    if (docsPage?.from === "chat") setTab(0);
    setDocsPage(null);
  };

  const [focused, setFocused] = useState(false);
  /** Docked sheet stays open after first engagement until Escape / blur-away. */
  const [sheetPinned, setSheetPinned] = useState(false);

  /** Messages at the last scroll: a loaded history jumps to the end, and
   * only a single new message glides in. */
  const shownCountRef = useRef(0);
  useLayoutEffect(() => {
    const added = messages.length - shownCountRef.current;
    shownCountRef.current = messages.length;
    if (!stickToBottomRef.current) return;
    scrollToBottom(messages.length <= 2 || added > 1 ? "auto" : "smooth");
  }, [messages, isSending, scrollToBottom, stickToBottomRef]);

  // The iframe is created when the visitor opens the chat, so the composer
  // takes focus straight away in both layouts.
  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  useEffect(() => {
    if (hasThread) setSheetPinned(true);
  }, [hasThread]);

  const showSheet =
    layout === "docked" &&
    (focused || sheetPinned || isSending || input.trim().length > 0);

  // Tell the embed loader to grow/shrink the docked iframe. This frame is
  // only as tall as the iframe, so the loader caps the height against the
  // host page's viewport.
  useEffect(() => {
    if (layout !== "docked") return;
    const height = showSheet ? 560 : 72;
    window.parent?.postMessage({ type: "chat-resize", height }, "*");
  }, [layout, showSheet]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSheetPinned(true);
    setTab(0);
    void sendMessage();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      setSheetPinned(true);
      setTab(0);
      void sendMessage();
    }
  };

  /** Chat and Docs tabs around the given chat content, or just the chat for
   * a team without published docs. */
  const withDocsTab = (chatContent: React.ReactNode) =>
    hasDocs ? (
      <Tabs
        theme={theme.theme}
        label="Help"
        value={tab}
        onValueChange={setTab}
        className="min-h-0 flex-1 gap-0"
        listClassName="shrink-0 px-3"
        panelClassName="flex min-h-0 flex-1 flex-col"
        items={[
          {
            label: (
              <span className="flex items-center gap-1.5">
                <MessageCircle aria-hidden className="h-4 w-4" />
                Chat
              </span>
            ),
            content: chatContent,
          },
          {
            label: (
              <span className="flex items-center gap-1.5">
                <BookOpen aria-hidden className="h-4 w-4" />
                Docs
              </span>
            ),
            content: (
              <ChatDocsView
                apiBaseUrl={apiBaseUrl}
                teamId={teamId}
                nav={docsNav}
                siteOrigin={siteOrigin}
                siteHosts={siteHosts}
                query={docsQuery}
                onQueryChange={setDocsQuery}
                page={docsPage}
                onOpenPage={setDocsPage}
                onBack={closeDocsPage}
                onAskAi={askAi}
              />
            ),
          },
        ]}
      />
    ) : (
      chatContent
    );

  const radiusPx =
    inputRadius === "none"
      ? "0px"
      : inputRadius === "sm"
        ? "6px"
        : inputRadius === "md"
          ? "10px"
          : inputRadius === "lg"
            ? "16px"
            : "9999px";
  const widthPx = inputWidth === "sm" ? 220 : inputWidth === "lg" ? 340 : 280;

  /** The AI is answering: on for the team and no person has the chat yet. */
  const aiActive = aiAnswers && !chat.humanHandling;
  const subtitle = isSending
    ? "Typing…"
    : aiActive
      ? hasDocs
        ? "AI assistant · answers from our docs"
        : "AI assistant"
      : chat.humanHandling
        ? "The team will reply here"
        : "We usually reply here";

  const header = (minimize: boolean) => (
    <ChatHeader
      name={name}
      subtitle={subtitle}
      accent={accent}
      onNewConversation={hasThread && !chat.isSession ? startOver : undefined}
      onClose={requestClose}
      minimize={minimize}
    />
  );

  const footer = (
    <ChatFooter
      aiAnswers={aiActive}
      onTalkToPerson={
        chat.canTalkToHuman && !chat.askingEmail
          ? () => void chat.talkToHuman()
          : undefined
      }
      connecting={chat.escalating}
    />
  );

  // A new conversation opens on a hello and the starter questions; not while
  // a stored one is loading.
  const welcome =
    hasThread || isHydrating || !chat.ready ? undefined : (
      <ChatWelcome
        name={name}
        accent={accent}
        greeting={greeting}
        aiAnswers={aiAnswers}
        hasDocs={hasDocs}
        starterQuestions={starterQuestions}
        onStarterQuestion={askAi}
      />
    );

  const afterMessages = chat.askingEmail ? (
    <ChatEmailCard
      name={name}
      busy={chat.escalating}
      onSend={chat.sendToTeam}
      onKeepChatting={chat.keepChatting}
    />
  ) : chat.replyEmail ? (
    <Caption theme={theme.theme} className="block pl-8 leading-5">
      The team will also reply to {chat.replyEmail}.
    </Caption>
  ) : undefined;

  const messageList = (className: string) => (
    <ChatMessageList
      messages={messages}
      isSending={isSending}
      name={name}
      accent={accent}
      listRef={listRef}
      bottomRef={bottomRef}
      onListScroll={onListScroll}
      onRate={chat.rateMessage}
      onRetry={chat.retryMessage}
      onOpenDoc={hasDocs ? openDocFromChat : undefined}
      siteOrigin={siteOrigin}
      welcome={welcome}
      after={afterMessages}
      className={className}
    />
  );

  const sendButton = (
    <button
      type="submit"
      disabled={!canSend}
      aria-label="Send message"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full shadow-sm transition enabled:hover:scale-105 enabled:active:scale-95 disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none"
      style={
        canSend || isSending
          ? { backgroundColor: accent.background, color: accent.foreground }
          : undefined
      }
    >
      {isSending ? (
        <SpinnerIcon className="h-3.5 w-3.5 animate-spin" color={accent.foreground} />
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.25}
          className="h-4 w-4"
          aria-hidden
        >
          <path
            d="M12 19V5M5 12l7-7 7 7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </button>
  );

  const attach = (
    <AttachControl
      attaching={attaching}
      disabled={isSending || attaching}
      accent={accent.background}
      onFiles={(files) => void attachFiles(files)}
    />
  );

  const textarea = (docked: boolean) => (
    <textarea
      ref={inputRef}
      value={input}
      onChange={(e) => setInput(e.target.value)}
      onKeyDown={onKeyDown}
      onFocus={
        docked
          ? () => {
              setFocused(true);
              setSheetPinned(true);
            }
          : undefined
      }
      onBlur={docked ? () => setFocused(false) : undefined}
      placeholder={placeholder}
      rows={1}
      disabled={isSending}
      enterKeyHint="send"
      aria-label="Message"
      className="max-h-[120px] min-h-[32px] flex-1 resize-none bg-transparent py-1.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
    />
  );

  if (layout === "docked") {
    return (
      <SiteThemeProvider theme={theme}>
        <div
          data-chat-panel
          className="pb-theme fl-chat flex h-full max-h-[min(560px,100vh)] min-h-0 w-full flex-col items-center justify-end gap-3 bg-transparent p-0 text-foreground [&>form]:mx-auto"
        >
          {}
          <style dangerouslySetInnerHTML={{ __html: themeCss }} />

          {showSheet && (
            <div
              className="flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
              style={{
                minHeight: "12rem",
                maxHeight: "min(480px, calc(100vh - 5rem))",
                height: "min(420px, calc(100vh - 5rem))",
              }}
            >
              {header(true)}
              {withDocsTab(
                messageList(
                  "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4",
                ),
              )}
              <div className="shrink-0 border-t border-border px-3 pb-2">{footer}</div>
            </div>
          )}

          <form
            onSubmit={onSubmit}
            className="w-full shrink-0"
            style={{ maxWidth: widthPx, width: "100%" }}
          >
            <PendingFileChips files={pendingFiles} onRemove={removePendingFile} />
            <div
              className="flex items-end gap-1.5 border border-border bg-card px-2 py-1.5 shadow-lg"
              style={{ borderRadius: radiusPx }}
            >
              {attach}
              {textarea(true)}
              {sendButton}
            </div>
          </form>
        </div>
      </SiteThemeProvider>
    );
  }

  return (
    <SiteThemeProvider theme={theme}>
      <div
        data-chat-panel
        className="pb-theme fl-chat flex h-full min-h-0 flex-col bg-background text-foreground"
      >
        {}
        <style dangerouslySetInnerHTML={{ __html: themeCss }} />
        {header(false)}

        {withDocsTab(
          <div className="flex min-h-0 flex-1 flex-col">
            {messageList(
              "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-background px-4 py-4",
            )}

            <form
              onSubmit={onSubmit}
              className="shrink-0 border-t border-border bg-card px-3 pb-2 pt-3"
            >
              <PendingFileChips files={pendingFiles} onRemove={removePendingFile} />
              <div
                className="flex items-end gap-1.5 border border-input bg-background px-2 py-1.5 transition focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30"
                style={{ borderRadius: radiusPx }}
              >
                {attach}
                {textarea(false)}
                {sendButton}
              </div>
              {footer}
            </form>
          </div>,
        )}
      </div>
    </SiteThemeProvider>
  );
}
