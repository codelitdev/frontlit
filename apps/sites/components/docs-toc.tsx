"use client";

import type { ThemeStyle } from "@frontlit/page-builder/models";
import { Caption } from "@frontlit/page-builder/primitives/server";
import { useEffect, useState } from "react";

/**
 * The "On this page" list. Highlights the section being read: the last
 * heading that has scrolled past the top band of the viewport, or the last
 * heading once the reader reaches the bottom of the page.
 */
export function DocsToc({
  headings,
  theme,
}: {
  headings: Array<{ id: string; text: string }>;
  theme: ThemeStyle;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const elements = headings
      .map((heading) => document.getElementById(heading.id))
      .filter((element): element is HTMLElement => element !== null);
    if (elements.length === 0) return;

    const update = () => {
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
      if (atBottom) {
        setActiveId(elements[elements.length - 1].id);
        return;
      }
      // Below the sticky header, with some reading room.
      const line = 120;
      let current: string | null = null;
      for (const element of elements) {
        if (element.getBoundingClientRect().top <= line) current = element.id;
        else break;
      }
      setActiveId(current ?? elements[0].id);
    };

    // At most one check per frame; reads ~a dozen rects, writes nothing.
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [headings]);

  return (
    <ul className="flex flex-col gap-2">
      {headings.map((heading) => {
        const isActive = heading.id === activeId;
        return (
          <li key={heading.id}>
            <a href={`#${heading.id}`} aria-current={isActive ? "location" : undefined}>
              <Caption
                theme={theme}
                className={
                  isActive
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }
              >
                {heading.text}
              </Caption>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
