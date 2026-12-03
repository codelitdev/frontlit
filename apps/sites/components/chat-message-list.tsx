"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Check, CircleAlert, Copy, ThumbsDown, ThumbsUp } from "lucide-react";
import {
  Button,
  Caption,
  MessageBubble,
  Text2,
} from "@frontlit/page-builder/primitives/server";
import { CitationList } from "@/components/citation-list";
import { ChatAvatar, type ChatAccent } from "@/components/chat-chrome";
import { ChatRichText } from "@/components/chat-rich-text";
import { PaperclipIcon } from "@/components/chat-icons";
import { useSiteThemeStyle } from "@/lib/site-theme-context";
import type { ChatMessage } from "@/lib/use-visitor-chat";

/** Answers stored on the server (as opposed to the greeting or a local
 * placeholder) have a public message id and can be rated. */
function canRate(message: ChatMessage) {
  return (
    message.author === "bot" &&
    !message.notice &&
    !message.error &&
    message.id.startsWith("tmsg_")
  );
}

/** A thread event such as "Sam has joined". */
function SystemLine({ text }: { text: string }) {
  const theme = useSiteThemeStyle();
  return (
    <div className="flex justify-center">
      <Caption theme={theme}>{text}</Caption>
    </div>
  );
}

/** Under an AI answer: Helpful / Not helpful (once it's stored) and Copy. */
function AnswerActions({
  message,
  onRate,
  copyText,
}: {
  message: ChatMessage;
  onRate?: (messageId: string, rating: "up" | "down") => void;
  copyText: () => string;
}) {
  const theme = useSiteThemeStyle();
  const [copied, setCopied] = useState(false);
  const rateable = Boolean(onRate) && canRate(message);
  const options = [
    { rating: "up" as const, label: "Helpful", Icon: ThumbsUp },
    { rating: "down" as const, label: "Not helpful", Icon: ThumbsDown },
  ];
  const iconButton = "size-7 shadow-none [&_svg]:size-3.5";
  return (
    <div className="mt-1 flex items-center gap-0.5">
      {rateable &&
        options.map(({ rating, label, Icon }) => {
          const selected = message.feedback === rating;
          return (
            <Button
              key={rating}
              theme={theme}
              type="button"
              variant="ghost"
              size="icon"
              className={`${iconButton} ${selected ? "text-foreground" : "text-muted-foreground"}`}
              aria-label={label}
              aria-pressed={selected}
              onClick={() => onRate?.(message.id, rating)}
            >
              <Icon fill={selected ? "currentColor" : "none"} />
            </Button>
          );
        })}
      <Button
        theme={theme}
        type="button"
        variant="ghost"
        size="icon"
        className={`${iconButton} text-muted-foreground`}
        aria-label={copied ? "Copied" : "Copy answer"}
        title={copied ? "Copied" : "Copy answer"}
        onClick={() => {
          void navigator.clipboard
            ?.writeText(copyText())
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => undefined);
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
      {message.feedback && (
        <Caption theme={theme} role="status" className="ml-1">
          Thanks for the feedback
        </Caption>
      )}
    </div>
  );
}

function Attachments({ message }: { message: ChatMessage }) {
  if (!message.attachments?.length) return null;
  return (
    <div className="mt-2 flex w-full flex-col gap-2">
      {message.attachments.map((file) =>
        file.mimeType.startsWith("image/") ? (
          <a
            key={file.attachmentId}
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className="block overflow-hidden rounded-lg border"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={file.thumbnailUrl || file.url}
              alt={file.fileName}
              className="max-h-48 max-w-full object-contain"
            />
          </a>
        ) : (
          <a
            key={file.attachmentId}
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-full items-center gap-1.5 truncate rounded-lg border bg-background px-2 py-1.5 text-xs underline-offset-2 hover:underline"
          >
            <PaperclipIcon className="h-3.5 w-3.5 shrink-0" />
            {file.fileName}
          </a>
        ),
      )}
    </div>
  );
}

/** A reply from the assistant: no bubble, the team's initial beside it, then
 * its sources and actions. */
function AssistantMessage({
  message,
  name,
  accent,
  onRate,
  onOpenDoc,
  siteOrigin,
}: {
  message: ChatMessage;
  name: string;
  accent: ChatAccent;
  onRate?: (messageId: string, rating: "up" | "down") => void;
  onOpenDoc?: (slug: string, anchor: string | null) => void;
  siteOrigin?: string;
}) {
  const theme = useSiteThemeStyle();
  const contentRef = useRef<HTMLDivElement>(null);
  const isAnswer = message.id !== "greeting" && !message.notice;
  return (
    <div className="flex items-start gap-2.5">
      <ChatAvatar name={name} accent={accent} size="sm" />
      <div className="flex min-w-0 flex-1 flex-col items-start">
        <div ref={contentRef} className="w-full pt-0.5">
          {message.doc ? (
            <ChatRichText doc={message.doc} />
          ) : (
            <Text2 theme={theme} className="whitespace-pre-wrap break-words">
              {message.content}
            </Text2>
          )}
        </div>
        <Attachments message={message} />
        <CitationList
          sources={message.sources}
          onOpenDoc={onOpenDoc}
          siteOrigin={siteOrigin}
        />
        {isAnswer && (
          <AnswerActions
            message={message}
            onRate={onRate}
            copyText={() => contentRef.current?.innerText.trim() ?? message.content}
          />
        )}
      </div>
    </div>
  );
}

/** A send that failed, with Retry when there's a question to send again. */
function ErrorLine({
  message,
  onRetry,
}: {
  message: ChatMessage;
  onRetry?: (messageId: string) => void;
}) {
  const theme = useSiteThemeStyle();
  return (
    <div role="alert" className="flex items-start gap-2 text-destructive">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <Text2 theme={theme} className="min-w-0 flex-1 text-destructive">
        {message.content}
      </Text2>
      {message.retry && onRetry && (
        <Button
          theme={theme}
          type="button"
          variant="outline"
          size="sm"
          className="h-7 shrink-0 border px-3 text-destructive shadow-none"
          onClick={() => onRetry(message.id)}
        >
          Retry
        </Button>
      )}
    </div>
  );
}

function TypingDots({ color }: { color: string }) {
  return (
    <div
      className="flex items-center gap-1 px-1 py-0.5"
      aria-label="Assistant is typing"
      role="status"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="inline-block h-1.5 w-1.5 animate-bounce rounded-full"
          style={{
            backgroundColor: color,
            animationDelay: `${i * 120}ms`,
          }}
        />
      ))}
    </div>
  );
}

export function ChatMessageList({
  messages,
  isSending,
  name,
  accent,
  listRef,
  bottomRef,
  onListScroll,
  onRate,
  onRetry,
  onOpenDoc,
  siteOrigin,
  welcome,
  after,
  className = "",
}: {
  messages: ChatMessage[];
  isSending: boolean;
  /** The team's name, for the assistant's initial. */
  name: string;
  accent: ChatAccent;
  listRef: RefObject<HTMLDivElement | null>;
  bottomRef: RefObject<HTMLDivElement | null>;
  onListScroll: () => void;
  onRate?: (messageId: string, rating: "up" | "down") => void;
  onRetry?: (messageId: string) => void;
  onOpenDoc?: (slug: string, anchor: string | null) => void;
  siteOrigin?: string;
  /** Shown on a new conversation in place of the greeting. */
  welcome?: ReactNode;
  /** Shown after the messages, such as the email card. */
  after?: ReactNode;
  className?: string;
}) {
  const theme = useSiteThemeStyle();
  const shown = welcome
    ? messages.filter((message) => message.id !== "greeting")
    : messages;
  return (
    <div
      ref={listRef}
      onScroll={onListScroll}
      className={className}
      role="log"
      aria-live="polite"
      aria-relevant="additions"
    >
      {welcome}
      {shown.map((message) => {
        if (message.author === "system") {
          return <SystemLine key={message.id} text={message.content} />;
        }
        if (message.error) {
          return <ErrorLine key={message.id} message={message} onRetry={onRetry} />;
        }
        if (message.role === "user") {
          return (
            <div key={message.id} className="flex flex-col items-end">
              <div className="flex max-w-[85%] flex-col items-end">
                {message.content && (
                  <MessageBubble theme={theme} from="visitor" accent={accent}>
                    {message.content}
                  </MessageBubble>
                )}
                <Attachments message={message} />
              </div>
            </div>
          );
        }
        if (message.notice) {
          return (
            <div key={message.id} className="flex flex-col pl-8">
              <Caption theme={theme} className="leading-5">
                {message.content}
              </Caption>
            </div>
          );
        }
        if (message.author === "agent") {
          return (
            <div key={message.id} className="flex flex-col items-start">
              <div className="flex max-w-[85%] flex-col items-start">
                <MessageBubble theme={theme} from="team">
                  {message.doc ? <ChatRichText doc={message.doc} /> : message.content}
                </MessageBubble>
                <Attachments message={message} />
                <Caption theme={theme} className="px-1 leading-6">
                  Support agent
                </Caption>
              </div>
            </div>
          );
        }
        return (
          <AssistantMessage
            key={message.id}
            message={message}
            name={name}
            accent={accent}
            onRate={onRate}
            onOpenDoc={onOpenDoc}
            siteOrigin={siteOrigin}
          />
        );
      })}

      {after}

      {isSending && (
        <div className="flex items-center gap-2.5">
          <ChatAvatar name={name} accent={accent} size="sm" />
          <TypingDots color={accent.background} />
        </div>
      )}

      <div ref={bottomRef} className="h-px w-full shrink-0" aria-hidden />
    </div>
  );
}
