"use client";

/**
 * The chat widget's frame around the messages (docs/chat-widget-docs.md
 * §4.1): header, welcome block with starter questions, and footer.
 */
import { useEffect, useState } from "react";
import { ChevronRight, Minus, SquarePen, Volume2, VolumeX, X } from "lucide-react";
import {
  Badge,
  Button,
  Caption,
  Header4,
  Input,
  Label,
  PageCard,
  Text2,
} from "@frontlit/page-builder/primitives/server";
import { isChimeMuted, setChimeMuted } from "@/lib/chime";
import { useSiteThemeStyle } from "@/lib/site-theme-context";

export type ChatAccent = { background: string; foreground: string };

/** The team's initial on its accent: the assistant's face in the widget. */
export function ChatAvatar({
  name,
  accent,
  size = "md",
}: {
  name: string;
  accent: ChatAccent;
  size?: "sm" | "md";
}) {
  const theme = useSiteThemeStyle();
  return (
    <Badge
      theme={theme}
      aria-hidden
      className={`shrink-0 justify-center border-0 p-0 ${size === "sm" ? "size-6 text-[11px]" : "size-9 text-sm"}`}
      style={{ backgroundColor: accent.background, color: accent.foreground }}
    >
      {(name.trim()[0] ?? "?").toUpperCase()}
    </Badge>
  );
}

/** Turns the new-reply chime on or off (remembered in this browser). */
function SoundToggle() {
  const theme = useSiteThemeStyle();
  const [muted, setMuted] = useState(false);
  useEffect(() => setMuted(isChimeMuted()), []);
  const Icon = muted ? VolumeX : Volume2;
  return (
    <Button
      theme={theme}
      type="button"
      variant="ghost"
      size="icon"
      className="size-8 text-muted-foreground shadow-none"
      aria-label={muted ? "Turn on reply sound" : "Turn off reply sound"}
      aria-pressed={!muted}
      title={muted ? "Reply sound off" : "Reply sound on"}
      onClick={() => {
        setChimeMuted(!muted);
        setMuted(!muted);
      }}
    >
      <Icon aria-hidden />
    </Button>
  );
}

export function ChatHeader({
  name,
  subtitle,
  accent,
  onNewConversation,
  onClose,
  closeLabel = "Close chat",
  minimize = false,
}: {
  name: string;
  subtitle: string;
  accent: ChatAccent;
  /** Given when there's a conversation to leave and it isn't a session chat. */
  onNewConversation?: () => void;
  onClose: () => void;
  closeLabel?: string;
  /** The docked layout collapses to its bar instead of closing. */
  minimize?: boolean;
}) {
  const theme = useSiteThemeStyle();
  const CloseIcon = minimize ? Minus : X;
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-3">
      <ChatAvatar name={name} accent={accent} />
      <div className="min-w-0 flex-1">
        <Text2 theme={theme} className="truncate font-semibold leading-tight">
          {name}
        </Text2>
        <Caption theme={theme} className="block truncate">
          {subtitle}
        </Caption>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {onNewConversation && (
          <Button
            theme={theme}
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground shadow-none"
            aria-label="New conversation"
            title="New conversation"
            onClick={onNewConversation}
          >
            <SquarePen aria-hidden />
          </Button>
        )}
        <SoundToggle />
        <Button
          theme={theme}
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground shadow-none"
          aria-label={closeLabel}
          onClick={onClose}
        >
          <CloseIcon aria-hidden />
        </Button>
      </div>
    </header>
  );
}

/** What a new conversation opens on: a hello and the team's starter
 * questions, which send on click. */
export function ChatWelcome({
  name,
  accent,
  greeting,
  aiAnswers,
  hasDocs,
  starterQuestions,
  onStarterQuestion,
}: {
  name: string;
  accent: ChatAccent;
  greeting: string | null;
  aiAnswers: boolean;
  hasDocs: boolean;
  starterQuestions: string[];
  onStarterQuestion: (question: string) => void;
}) {
  const theme = useSiteThemeStyle();
  const intro =
    greeting ||
    (aiAnswers && hasDocs
      ? `Ask anything about ${name}. Answers come from our docs, and you can reach the team any time.`
      : `Ask anything about ${name}, and the team will get back to you.`);
  return (
    <div className="flex flex-col gap-3">
      <ChatAvatar name={name} accent={accent} />
      <div className="flex flex-col gap-1">
        <Header4 theme={theme} as="h2" className="text-lg">
          Hi, how can we help?
        </Header4>
        <Text2 theme={theme} className="text-muted-foreground">
          {intro}
        </Text2>
      </div>
      {starterQuestions.length > 0 && (
        <ul aria-label="Suggested questions" className="flex flex-col gap-2">
          {starterQuestions.map((question) => (
            <li key={question}>
              <Button
                theme={theme}
                type="button"
                variant="outline"
                className="h-auto w-full justify-between gap-2 whitespace-normal border py-2.5 text-left font-normal shadow-none"
                onClick={() => onStarterQuestion(question)}
              >
                {question}
                <ChevronRight aria-hidden className="text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Under the composer: a word of caution about AI answers, the way to a
 * person, and who makes the widget. */
export function ChatFooter({
  aiAnswers,
  onTalkToPerson,
  connecting,
}: {
  aiAnswers: boolean;
  /** Given while a person can be asked to take over. */
  onTalkToPerson?: () => void;
  connecting: boolean;
}) {
  const theme = useSiteThemeStyle();
  return (
    <div className="flex items-center justify-between gap-3 px-1 pt-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1">
        {aiAnswers && <Caption theme={theme}>AI answers can be wrong.</Caption>}
        {onTalkToPerson && (
          <Button
            theme={theme}
            type="button"
            variant="link"
            disabled={connecting}
            className="h-auto p-0 text-xs font-normal text-muted-foreground underline underline-offset-2 shadow-none"
            onClick={onTalkToPerson}
          >
            {connecting ? "Connecting…" : "Talk to a person"}
          </Button>
        )}
      </div>
      <a
        href="https://frontlit.app"
        target="_blank"
        rel="noreferrer"
        className="shrink-0 underline underline-offset-2"
      >
        <Caption theme={theme}>Powered by FrontLit</Caption>
      </a>
    </div>
  );
}

/** Passing to a person in an anonymous chat: where can the team reply?
 * The email is optional; without it the team replies in the chat. */
export function ChatEmailCard({
  name,
  busy,
  onSend,
  onKeepChatting,
}: {
  name: string;
  busy: boolean;
  onSend: (email: string) => Promise<boolean>;
  onKeepChatting: () => void;
}) {
  const theme = useSiteThemeStyle();
  const [email, setEmail] = useState("");
  const [failed, setFailed] = useState(false);
  return (
    <PageCard
      theme={theme}
      className="ml-8 border border-border bg-muted/50 p-4 shadow-none"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setFailed(!(await onSend(email)));
        }}
      >
        <Text2 theme={theme}>
          <strong>Want to ask the {name} team?</strong> Leave your email and
          they&rsquo;ll reply there too.
        </Text2>
        <div className="flex flex-col gap-1.5">
          <Label theme={theme} htmlFor="chat-reply-email">
            Your email
          </Label>
          <Input
            theme={theme}
            id="chat-reply-email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        {failed && (
          <Caption theme={theme} role="alert" className="text-destructive">
            Couldn&rsquo;t send. Try again.
          </Caption>
        )}
        <div className="flex flex-wrap gap-2">
          <Button theme={theme} type="submit" disabled={busy}>
            {busy ? "Sending…" : "Send to the team"}
          </Button>
          <Button
            theme={theme}
            type="button"
            variant="outline"
            className="border shadow-none"
            onClick={onKeepChatting}
          >
            Keep chatting
          </Button>
        </div>
      </form>
    </PageCard>
  );
}
