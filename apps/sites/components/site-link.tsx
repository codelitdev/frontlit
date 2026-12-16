"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * `next/link` that prefetches on intent (hover, focus, touch) instead of
 * whenever it scrolls into view. Public pages are fully cached, so a
 * viewport prefetch downloads each linked page, its data and its preloaded
 * hero image; a docs sidebar alone would fetch every article up front.
 *
 * `eagerPrefetch` links (the header) keep Next's viewport prefetch: they are
 * few, and a hover rarely gives a prefetch enough time before the click.
 */
export function SiteLink({
  eagerPrefetch = false,
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...props
}: ComponentProps<typeof Link> & { eagerPrefetch?: boolean }) {
  const [intent, setIntent] = useState(false);
  return (
    <Link
      {...props}
      prefetch={eagerPrefetch || intent ? props.prefetch : false}
      onMouseEnter={(event) => {
        setIntent(true);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        setIntent(true);
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        setIntent(true);
        onTouchStart?.(event);
      }}
    />
  );
}
