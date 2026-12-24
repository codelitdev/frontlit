"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** What an MCP server says about a tool or an input. It's written for AI and
 * can be very long, so people see two lines until they ask for the rest. */
export function ServerText({
  about,
  text,
  className,
}: {
  /** What it describes, for people who can't see it. */
  about: string;
  text: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  const paragraph = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const element = paragraph.current;
    if (!element || open) return;
    const observer = new ResizeObserver(() =>
      setIsCut(element.scrollHeight > element.clientHeight + 1),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);

  if (!text) return null;
  return (
    <div className={cn("text-sm text-muted-foreground", className)}>
      <p
        ref={paragraph}
        className={cn("break-words", open ? "whitespace-pre-line" : "line-clamp-2")}
      >
        {text}
      </p>
      {(isCut || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-0.5 rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:shadow-[0_0_0_3px_var(--primary-soft)]"
        >
          {open ? "Show less" : "Show more"}
          <span className="sr-only"> about {about}</span>
        </button>
      )}
    </div>
  );
}
