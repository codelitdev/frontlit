import type { WidgetInstanceRow } from "../db/schema";

/** A script embed is code on the team's site, like a code snippet, so adding
 * or changing one follows the same rule (`mayRunSiteCode`). */
export class ScriptEmbedForbiddenError extends Error {
  constructor() {
    super(
      "Only the team owner can add or change a script embed. Use a URL embed, or ask the owner.",
    );
    this.name = "ScriptEmbedForbiddenError";
  }
}

function scriptEmbeds(layout: WidgetInstanceRow[]): string[] {
  return layout
    .filter((widget) => widget.name === "embed")
    .map((widget) => (widget.settings ?? {}) as Record<string, unknown>)
    .filter((settings) => settings.contentType === "script" && settings.content)
    .map((settings) => String(settings.content));
}

/** Throws when `next` has a script embed that `known` doesn't. */
export function assertScriptEmbedsAllowed(
  next: WidgetInstanceRow[],
  known: WidgetInstanceRow[],
): void {
  const existing = new Set(scriptEmbeds(known));
  if (scriptEmbeds(next).some((content) => !existing.has(content)))
    throw new ScriptEmbedForbiddenError();
}
