"use client";

import { useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, FileText } from "lucide-react";
import { Button, Caption, Text2 } from "@frontlit/page-builder/primitives/server";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@frontlit/page-builder/islands/dropdown-menu";
import { markdownUrl } from "@frontlit/site-seo";
import { useSiteThemeStyle } from "@/lib/site-theme-context";

/** Plain strings: the server's `DocsStrings` functions can't cross over. */
export interface DocsPageActionLabels {
  copyPage: string;
  copied: string;
  pageActions: string;
  copyPageHint: string;
  viewMarkdown: string;
  viewMarkdownHint: string;
  openInChatGpt: string;
  openInClaude: string;
  askHint: string;
  /** The AI prompt with `{url}` where the page's Markdown URL goes. */
  askAbout: string;
}

function BrandIcon({ path }: { path: string }) {
  return (
    <svg fill="currentColor" viewBox="0 0 24 24" aria-hidden="true" className="size-4">
      <path d={path} />
    </svg>
  );
}

const openAIPath =
  "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0462 6.0462 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z";
const claudePath =
  "M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z";

/** Copies text fetched on click. Safari only allows a clipboard write inside
 * the click, so the fetch goes in as a pending ClipboardItem where we can. */
async function copyFrom(url: string) {
  const text = () =>
    fetch(url).then((res) => {
      if (!res.ok) throw new Error(`${res.status}`);
      return res.text();
    });
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": text().then((t) => new Blob([t], { type: "text/plain" })),
      }),
    ]);
    return;
  }
  await navigator.clipboard.writeText(await text());
}

/**
 * "Copy page" with a menu of the page's Markdown and AI chat links, at the
 * end of a docs page's title row (the Mintlify / GitBook layout).
 */
export function DocsPageActions({
  path,
  labels,
}: {
  /** The page's own path, e.g. `/docs/install` or `/fr/docs/install`. */
  path: string;
  labels: DocsPageActionLabels;
}) {
  const theme = useSiteThemeStyle();
  const [copied, setCopied] = useState(false);
  const md = markdownUrl(path);

  const copy = () => {
    copyFrom(md).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      },
      () => window.open(md, "_blank", "noopener"),
    );
  };

  const prompt = () =>
    labels.askAbout.replace("{url}", new URL(md, window.location.origin).toString());
  const open = (href: string) => window.open(href, "_blank", "noopener,noreferrer");

  const item = (icon: ReactNode, title: string, hint: string, onSelect: () => void) => (
    <DropdownMenuItem theme={theme} onSelect={onSelect} className="items-start gap-3">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="flex flex-col">
        <Text2 theme={theme}>{title}</Text2>
        <Caption theme={theme}>{hint}</Caption>
      </span>
    </DropdownMenuItem>
  );

  return (
    <div className="flex shrink-0 items-center">
      <Button
        theme={theme}
        variant="outline"
        size="sm"
        onClick={copy}
        className="gap-2 rounded-r-none border-r-0"
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? labels.copied : labels.copyPage}
      </Button>
      <DropdownMenu theme={theme}>
        <DropdownMenuTrigger asChild>
          <Button
            theme={theme}
            variant="outline"
            size="sm"
            aria-label={labels.pageActions}
            className="rounded-l-none px-2"
          >
            <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          theme={theme}
          align="end"
          collisionPadding={16}
          className="w-72"
        >
          {item(
            <Copy className="size-4" />,
            labels.copyPage,
            labels.copyPageHint,
            copy,
          )}
          {item(
            <FileText className="size-4" />,
            labels.viewMarkdown,
            labels.viewMarkdownHint,
            () => open(md),
          )}
          {item(
            <BrandIcon path={openAIPath} />,
            labels.openInChatGpt,
            labels.askHint,
            () =>
              open(
                `https://chatgpt.com/?${new URLSearchParams({ hints: "search", q: prompt() })}`,
              ),
          )}
          {item(
            <BrandIcon path={claudePath} />,
            labels.openInClaude,
            labels.askHint,
            () => open(`https://claude.ai/new?${new URLSearchParams({ q: prompt() })}`),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
