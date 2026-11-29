"use client";

import { useMemo } from "react";
import { TextRenderer } from "@frontlit/text-editor/renderer";
import type { TextEditorContent } from "@frontlit/text-editor";
import { useSiteThemeStyle } from "@/lib/site-theme-context";

/** A reply from the team or the AI, as rich text in a chat bubble: the
 * theme's fonts at the bubble's size, with lists and spacing that fit. */
export function ChatRichText({ doc }: { doc: unknown }) {
  const theme = useSiteThemeStyle();
  const chatTheme = useMemo(() => {
    const compact = { fontSize: "text-sm", lineHeight: "leading-relaxed" };
    const typography = theme.typography;
    return {
      ...theme,
      typography: {
        ...typography,
        text1: { ...typography?.text1, ...compact },
        link: { ...typography?.link, fontSize: "text-sm" },
        header1: { ...typography?.header4, ...compact, fontWeight: "font-semibold" },
        header2: { ...typography?.header4, ...compact, fontWeight: "font-semibold" },
        header3: { ...typography?.header4, ...compact, fontWeight: "font-semibold" },
        header4: { ...typography?.header4, ...compact, fontWeight: "font-semibold" },
      },
    };
  }, [theme]);
  return (
    <div className="flex flex-col gap-2 break-words [&_p]:!my-0 [&_p+p]:!mt-2 [&_p]:whitespace-pre-wrap [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&_pre]:overflow-x-auto [&_pre]:text-xs">
      <TextRenderer json={doc as TextEditorContent} theme={chatTheme} />
    </div>
  );
}
