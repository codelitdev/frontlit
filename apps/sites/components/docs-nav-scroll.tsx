"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

/** Every docs page renders its own sidebar, so the position is kept here. */
let lastScrollTop = 0;

/**
 * The docs sidebar's scroll area. It keeps its position from page to page and
 * brings the current page's link into view when that position hides it.
 */
export function DocsNavScroll({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    // Not a scroll area when the sidebar is collapsed on narrow screens.
    if (!el || el.scrollHeight <= el.clientHeight) return;
    el.scrollTop = lastScrollTop;
    const current = el.querySelector('[aria-current="page"]');
    if (!current) return;
    const area = el.getBoundingClientRect();
    const link = current.getBoundingClientRect();
    if (link.top < area.top || link.bottom > area.bottom)
      el.scrollTop += link.top - area.top - (area.height - link.height) / 2;
  }, []);

  return (
    <div
      ref={ref}
      className={className}
      onScroll={(event) => {
        lastScrollTop = event.currentTarget.scrollTop;
      }}
    >
      {children}
    </div>
  );
}
