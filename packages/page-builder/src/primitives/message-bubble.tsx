import type React from "react";
import type { ThemeStyle } from "../models";
import { cn } from "./lib/utils";

export interface MessageBubbleProps extends React.HTMLAttributes<HTMLDivElement> {
  theme?: ThemeStyle;
  /** `visitor`: the person chatting, on the accent. `team`: a reply from a
   * teammate, on the muted surface. */
  from: "visitor" | "team";
  /** Colours for a visitor bubble; defaults to the theme's primary. */
  accent?: { background: string; foreground: string };
}

/**
 * One chat message in a themed bubble. Font follows the theme's small body
 * text and the corners follow its cards, so a square-cornered site gets
 * square bubbles. The corner on the sender's side stays tighter.
 */
export const MessageBubble: React.FC<MessageBubbleProps> = ({
  theme,
  from,
  accent,
  className = "",
  style,
  children,
  ...props
}) => {
  const typography = theme?.typography?.text2;
  const radius = theme?.interactives?.card?.border?.radius ?? "rounded-2xl";
  const visitor = from === "visitor";
  return (
    <div
      data-from={from}
      className={cn(
        "max-w-full whitespace-pre-wrap break-words px-3.5 py-2 text-sm leading-relaxed",
        typography?.fontFamily,
        radius,
        visitor
          ? "rounded-br-sm bg-primary text-primary-foreground"
          : "rounded-bl-sm bg-muted text-foreground",
        className,
      )}
      style={
        visitor && accent
          ? { backgroundColor: accent.background, color: accent.foreground, ...style }
          : style
      }
      {...props}
    >
      {children}
    </div>
  );
};
