import { createElement, type ComponentProps } from "react";

type TextRenderer = typeof import("@frontlit/text-editor/renderer").TextRenderer;

let renderer: TextRenderer | null = null;
let loading: Promise<boolean> | null = null;

/** Loads the rich text renderer, which is too large to send with every chat.
 * Await it before formatted content enters state, so the content has its full
 * height from its first render. Resolves to false when the load fails; the
 * next call tries again. */
export function loadRichText(): Promise<boolean> {
  loading ??= import("@frontlit/text-editor/renderer").then(
    (module) => {
      renderer = module.TextRenderer;
      return true;
    },
    () => {
      loading = null;
      return false;
    },
  );
  return loading;
}

/** Formatted content, or null if `loadRichText` hasn't loaded the renderer. */
export function renderRichText(props: ComponentProps<TextRenderer>) {
  return renderer && createElement(renderer, props);
}
