"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { prepareEmbed } from "./inline-embed";

const MAX_HEIGHT = 10_000;

// Reports the snippet's height; the frame has no other way to size itself.
const HEIGHT_REPORTER = `<script>(()=>{const h=document.getElementById("embed");const r=()=>parent.postMessage({embedHeight:h.getBoundingClientRect().height},"*");new ResizeObserver(r).observe(h);r()})()</script>`;

/** The height a frame reported, or null. The snippet can post anything, so
 * only a finite number from this frame's own window counts, capped. */
export function heightFromMessage(
  event: Pick<MessageEvent, "source" | "data">,
  frame: Window | null | undefined,
): number | null {
  if (!frame || event.source !== frame) return null;
  const height = (event.data as { embedHeight?: unknown } | null)?.embedHeight;
  if (typeof height !== "number" || !Number.isFinite(height)) return null;
  return Math.min(MAX_HEIGHT, Math.max(0, Math.ceil(height)));
}

/** The site styles a snippet inherits when it is inline: text styles and the
 * theme variables it uses. */
function inheritedStyles(host: Element, content: string): string {
  const computed = host.ownerDocument.defaultView?.getComputedStyle(host);
  if (!computed) return "";
  const names = new Set([
    "color",
    "font-family",
    "font-size",
    "line-height",
    ...(content.match(/--[\w-]+/g) ?? []),
  ]);
  return [...names]
    .map((name) => [name, computed.getPropertyValue(name).trim()])
    .filter(([, value]) => value && !/[<>{};]/.test(value))
    .map(([name, value]) => `${name}:${value};`)
    .join("");
}

export function sandboxDocument(content: string, styles: string, dark: boolean) {
  const { links, body } = prepareEmbed(content);
  return `<!doctype html><html><head>${links}<style>html{${styles}}body{margin:0;background:transparent}</style></head><body><div id="embed"${dark ? ' class="dark"' : ""}><template shadowrootmode="open">${body}</template></div>${HEIGHT_REPORTER}</body></html>`;
}

/**
 * The editor's version of `InlineEmbed`. The editor runs on the admin app's
 * origin, where an inline snippet could act as the signed-in person, so here
 * it runs in a frame with an origin of its own. Never add `allow-same-origin`.
 */
export const SandboxedEmbed = ({
  content,
  className,
  style,
}: {
  content: string;
  className?: string;
  style?: React.CSSProperties;
}) => {
  const ref = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string>();
  const [height, setHeight] = useState(0);

  // After every render: a theme or colour mode change re-renders the block
  // and changes the styles it inherits.
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    setSrcDoc(
      sandboxDocument(
        content,
        inheritedStyles(frame, content),
        Boolean(frame.closest(".dark")),
      ),
    );
  });

  useEffect(() => {
    // The builder renders this inside its preview frame, which is the window
    // the snippet's frame posts to.
    const view = ref.current?.ownerDocument.defaultView;
    if (!view) return;
    const onMessage = (event: MessageEvent) => {
      const next = heightFromMessage(event, ref.current?.contentWindow);
      if (next !== null) setHeight(next);
    };
    view.addEventListener("message", onMessage);
    return () => view.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      ref={ref}
      title="Embed"
      className={className}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-popups allow-forms"
      referrerPolicy="no-referrer"
      style={{ display: "block", width: "100%", height, border: 0, ...style }}
    />
  );
};
